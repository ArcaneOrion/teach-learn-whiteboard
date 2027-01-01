/**
 * 原生 HTTP fetch 的单元测试
 *
 * 真机/浏览器里才有原生桥；这里把 Capacitor 的 CapacitorHttp 换成假的，
 * 验证：
 *   · 有原生桥 → 走原生、转成它要的选项、把返回包成 Response
 *   · 没有原生桥 → 退回普通 fetch（网页开发时不受影响）
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const requestMock = vi.fn();
const isNativePlatformMock = vi.fn();
const isPluginAvailableMock = vi.fn();

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => isNativePlatformMock(),
    isPluginAvailable: (name: string) => isPluginAvailableMock(name),
  },
  CapacitorHttp: {
    request: (options: unknown) => requestMock(options),
  },
}));

const { nativeFetch, hasNativeHttp } = await import('./nativeFetch');

beforeEach(() => {
  requestMock.mockReset();
  isNativePlatformMock.mockReturnValue(true);
  isPluginAvailableMock.mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('hasNativeHttp', () => {
  it('原生平台 + 插件可用 → true', () => {
    expect(hasNativeHttp()).toBe(true);
  });

  it('浏览器（非原生平台）→ false', () => {
    isNativePlatformMock.mockReturnValue(false);
    expect(hasNativeHttp()).toBe(false);
  });

  it('原生平台但插件不可用 → false', () => {
    isPluginAvailableMock.mockReturnValue(false);
    expect(hasNativeHttp()).toBe(false);
  });
});

describe('nativeFetch', () => {
  it('★ 走原生 HTTP：把 URL/method/headers/body 转给它，返回包成 Response', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      data: 'data: {"choices":[]}\n\ndata: [DONE]\n\n',
    });
    const inner = vi.fn();

    const res = await nativeFetch(inner as unknown as typeof fetch)(
      'https://token.sensenova.cn/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer sk-x', 'Content-Type': 'application/json' },
        body: '{"model":"sensenova-6.9-flash","stream":true}',
      },
    );

    expect(inner).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledTimes(1);
    const opts = requestMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(opts['url']).toBe('https://token.sensenova.cn/v1/chat/completions');
    expect(opts['method']).toBe('POST');
    expect((opts['headers'] as Record<string, string>)['authorization']).toBe('Bearer sk-x');
    expect(opts['data']).toBe('{"model":"sensenova-6.9-flash","stream":true}');
    expect(opts['responseType']).toBe('text');

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data:');
    expect(res.headers.get('content-type')).toBe('text/event-stream');
  });

  it('没有原生桥 → 原样退回普通 fetch（网页开发时不受影响）', async () => {
    isNativePlatformMock.mockReturnValue(false);
    const inner = vi.fn(async () => new Response('ok', { status: 200 }));

    const res = await nativeFetch(inner as unknown as typeof fetch)('https://example.invalid/v1', {
      method: 'GET',
    });

    expect(inner).toHaveBeenCalledTimes(1);
    expect(requestMock).not.toHaveBeenCalled();
    expect(await res.text()).toBe('ok');
  });

  it('原生调用失败 → 退回普通 fetch，而不是把异常抛给用户', async () => {
    requestMock.mockRejectedValue(new Error('native bridge down'));
    const inner = vi.fn(async () => new Response('fallback', { status: 200 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await nativeFetch(inner as unknown as typeof fetch)('https://example.invalid/v1', {
      method: 'POST',
      body: '{}',
    });

    expect(inner).toHaveBeenCalledTimes(1);
    expect(await res.text()).toBe('fallback');
  });

  it('已经 abort 的信号 → 不发请求、直接抛 AbortError', async () => {
    const controller = new AbortController();
    controller.abort();
    const inner = vi.fn();

    await expect(
      nativeFetch(inner as unknown as typeof fetch)('https://x/v1', {
        method: 'POST',
        body: '{}',
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(requestMock).not.toHaveBeenCalled();
    expect(inner).not.toHaveBeenCalled();
  });
});

describe('超时与取消（原生请求不停留在界面）', () => {
  it('配了超时 → 传给原生的 connectTimeout / readTimeout', async () => {
    requestMock.mockResolvedValue({ status: 200, headers: {}, data: '{}' });
    const inner = vi.fn();
    await nativeFetch(inner as unknown as typeof fetch, 45000)('https://x/v1', {
      method: 'POST',
      body: '{}',
    });
    const opts = requestMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(opts['connectTimeout']).toBe(45000);
    expect(opts['readTimeout']).toBe(45000);
  });

  it('★ 请求还在路上时用户点停止 → 立刻结束等待，不退回重发', async () => {
    let resolveNative: (v: unknown) => void = () => {};
    requestMock.mockReturnValue(new Promise((resolve) => { resolveNative = resolve; }));
    const inner = vi.fn(async () => new Response('should not happen'));
    const controller = new AbortController();
    const p = nativeFetch(inner as unknown as typeof fetch)('https://x/v1', {
      method: 'POST',
      body: '{}',
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(p).rejects.toThrow();
    expect(inner).not.toHaveBeenCalled();
    resolveNative({ status: 200, headers: {}, data: '{}' });
  });

  it('204 响应 → 空 body（Response 不接受 null body 以外的东西）', async () => {
    requestMock.mockResolvedValue({ status: 204, headers: {}, data: '' });
    const inner = vi.fn();
    const res = await nativeFetch(inner as unknown as typeof fetch)('https://x/v1', { method: 'GET' });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });
});

describe('原生响应头清理（避免二次解码）', () => {
  it('★ 去掉 content-encoding / content-length（Android 已解码过正文）', async () => {
    requestMock.mockResolvedValue({
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'content-encoding': 'gzip',
        'Content-Length': '1234',
        'x-request-id': 'abc',
      },
      data: 'data: {}\n\n',
    });
    const inner = vi.fn();
    const res = await nativeFetch(inner as unknown as typeof fetch)('https://x/v1', { method: 'GET' });
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(res.headers.get('x-request-id')).toBe('abc');
    expect(await res.text()).toBe('data: {}\n\n');
  });
});
