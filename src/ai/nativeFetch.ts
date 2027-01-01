/**
 * 走安卓原生 HTTP 的 fetch 实现（给「原生请求」渠道用）
 *
 * ## 为什么需要它
 *
 * 有些厂商端点（实测 SenseNova 的 token.sensenova.cn）的 CORS 预检恒返回 404，
 * 且不返回 Access-Control-Allow-Headers —— 浏览器里带 Authorization 的 POST
 * 在预检阶段就被拒，前端只拿到 `TypeError: Failed to fetch`。
 *
 * 安卓 App 里跑的是 WebView，同样受跨域检查约束 —— 装上手机也还是这个错。
 * curl / Node 不发送预检，所以「用 curl 试了是通的」完全不能说明问题。
 *
 * Capacitor 自带一个原生 HTTP 插件（CapacitorHttp）：请求由安卓原生网络栈发出，
 * 不经过 WebView 的跨域检查。这里把它包成一个 fetch 实现，**只给勾了
 * 「原生请求」的渠道用** —— 不用全局 patch window.fetch，不影响其它渠道和页面内请求。
 *
 * ## 代价
 *
 * 原生插件返回的是**完整响应**（读完整个 body 才回调），不是逐字流式。
 * 所以模型会先思考一会儿、再一次性出现，而不是一个字一个字蹦。
 * 这是绕开 CORS 的代价 —— 对「让 SenseNova 能在 App 里用」这个目标值得。
 *
 * 浏览器里（没有原生插件）自动退回普通 fetch。
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core';

/** 原生桥是否可用（真机 / 原生容器里才有） */
export function hasNativeHttp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('CapacitorHttp');
}

/**
 * 把标准的 fetch 参数转成 CapacitorHttp 的请求选项。
 *
 * ⚠️ 原生端的 data 只能是字符串/JSON（FormData 之类不支持），
 * 我们这个场景发的是 JSON 字符串，正好合适。
 */
async function toNativeOptions(
  resource: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs?: number,
): Promise<Parameters<typeof CapacitorHttp.request>[0]> {
  const url = typeof resource === 'string' ? resource : resource instanceof URL ? resource.toString() : resource.url;
  const headers: Record<string, string> = {};
  if (init?.headers !== undefined) {
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
  }
  let data: string | undefined;
  const method = (init?.method ?? 'GET').toUpperCase();

  if (init?.body !== undefined && init.body !== null) {
    // 我们只发 JSON 字符串；BodyInit 的其它形态不在这个场景里
    if (typeof init.body === 'string') data = init.body;
    else if (init.body instanceof URLSearchParams) data = init.body.toString();
  }

  return {
    url,
    method,
    headers,
    // dataType 是 Capacitor 给 file/formData 特殊编码用的；我们发的是现成的
    // JSON 字符串，按原样作为请求体发出去就行，不需要设置它
    ...(data !== undefined ? { data } : {}),
    // 不用 responseType=json —— SSE 是 text/event-stream，必须原样拿文本
    responseType: 'text',
    // 用户配了超时就顺着传给原生层；没配用原生默认
    ...(timeoutMs !== undefined
      ? { connectTimeout: timeoutMs, readTimeout: timeoutMs }
      : {}),
  };
}

/**
 * 让一个不可取消的原生 Promise 提前结束（超时 / 用户点停止）。
 *
 * 原生 HTTP 插件没有把请求和 AbortSignal 连起来的接口 —— 请求已经在路上了，
 * 我们掐不断它；但**界面不能一直干等**。所以这里只把「外面的等待」结束掉：
 * 一旦 signal abort，立刻抛 AbortError，界面恢复正常（模型输出作废）。
 * 这个 Promise 本身还会在后台自然结束，不影响任何东西。
 */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * 原生响应头 → 交给新 Response 之前先去掉「已经由我们解码过」的那几项。
 *
 * Android 的 HttpURLConnection 会自己处理 gzip，返回的 data 已经是解码后的文本；
 * 但响应头里可能还留着 `content-encoding: gzip` / `content-length`。原样把它
 * 挂到我们自己用正文造出来的 Response 上，浏览器会按头去再解一次 —— 正文就废了。
 */
function sanitizeResponseHeaders(headers: Record<string, string>): Record<string, string> {
  const drop = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection']);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!drop.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}

/**
 * 生成一个 fetch 实现：优先走原生 HTTP，失败就退回普通 fetch。
 *
 * @param fetchInner 普通 fetch（留给浏览器/降级，也方便测试）
 */
export function nativeFetch(
  fetchInner: typeof fetch = globalThis.fetch,
  timeoutMs?: number,
): typeof fetch {
  return async (resource, init) => {
    if (!hasNativeHttp()) return fetchInner(resource, init);

    // 取消：原生插件没有把这个请求和 AbortSignal 连起来的接口，
    // 这里至少做到「已经不想要了就不发」，发出去之后无法中途掐断。
    if (init?.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    try {
      const options = await toNativeOptions(resource, init ?? undefined, timeoutMs);
      const response = await raceAbort(
        CapacitorHttp.request(options),
        init?.signal ?? undefined,
      );
      return new Response(
        response.status === 204
          ? null
          : typeof response.data === 'string'
            ? response.data
            : JSON.stringify(response.data),
        {
          status: response.status,
          headers: sanitizeResponseHeaders(response.headers),
        },
      );
    } catch (err) {
      // 用户点「停止」/ 已经 abort → 不要再偷偷重发一次请求：
      // 用户要的就是停下来，退回普通 fetch 只会让请求再飞一遍。
      if (init?.signal?.aborted === true || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      // 原生插件调用失败（比如权限、未知异常）→ 退回普通 fetch，
      // 至少让用户看到真正的错误，而不是这里抛出来的莫名异常
      console.error('原生 HTTP 请求失败，退回普通 fetch：', err);
      return fetchInner(resource, init);
    }
  };
}
