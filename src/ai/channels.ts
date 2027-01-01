/**
 * 渠道（模型供应商）注册表
 *
 * 产品定位是 BYOK —— 自己配 Key（产品文档 §3.3 / §18.6）。
 * 同时内置若干**公开的免费渠道**，界面上只暴露名称，让用户零配置就能先跑起来。
 *
 * ⚠️ 界线（产品文档 §18.6）：
 *   · 可以内置**公开的免费渠道** —— 本来就人人可用，没有"秘密"可泄露
 *   · **绝不能内置你自己付费的 Key** —— APK 可解包，泄露后无法撤销（撤销 = 所有用户同时坏掉）、
 *     账单是你的、且多数厂商条款禁止分发 Key
 *   区别的本质：前者泄露的是公开信息，后者泄露的是你的钱。
 *
 * ⚠️ 选内置渠道时的硬约束：**必须挑「浏览器可直连」的那几家**。
 *   实测（技术文档 §7.3）：DeepSeek / 硅基流动 / 智谱 / 通义 / xAI 可以直接从浏览器调；
 *   OpenAI / OpenRouter / Moonshot / Google 会被 CORS 挡住（在安卓 App 里走原生 HTTP 才行）。
 *   如果内置渠道挑了一家浏览器调不通的，开发时会一直失败，而真机上却是好的 —— 极难排查。
 */

import {
  createModels,
  createProvider,
  type CredentialStore,
  type Model,
} from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';

import type { Store } from '../store/types';

export type ChannelKind = 'user' | 'builtin' | 'demo';

export interface ChannelConfig {
  id: string;
  /** 用户看到的全部信息（内置渠道只暴露名字） */
  name: string;
  baseUrl: string;
  modelIds: string[];
  kind: ChannelKind;
  /** 内置免费渠道恒为 true —— 界面要如实标注，不承诺可用性 */
  unstable: boolean;
  /**
   * 这个渠道的模型能不能看图片。
   *
   * 不填 = true：用户自己配的 OpenAI 兼容端点，默认按「多模态」处理 ——
   * 因为「让 AI 看笔迹」是本产品的核心功能，默认关掉的话，
   * 模型会回复"我只看到文字看不到图"，用户完全不知道该去哪打开。
   * 如果端点的模型确实只吃文字，把它设为 false 即可。
   */
  supportsVision?: boolean;
  /**
   * 自定义 HTTP 请求头（DSH 的 Provider.headers 同款）。
   *
   * 有些网关要求额外头（鉴权、版本、路由），或者某些模型需要发一个开关头。
   * 合并进每个请求，覆盖同名默认头。
   */
  headers?: Record<string, string>;
  /**
   * 请求超时（毫秒，DSH 的 timeoutMs）。
   *
   * 默认不开（交给 SDK 自己的 10 分钟）；填了就对每次请求生效 ——
   * 网络差/模型慢的端点可以调大，本地小模型可以调小以免一直等。
   */
  timeoutMs?: number;
  /**
   * 失败重试次数（DSH 的 retryPolicy / maxRetriesPerCandidate）。
   *
   * 默认 2（SDK 默认）。设为 0 就是不重试。只对网络/超时/5xx 这类可重试错误生效。
   */
  maxRetries?: number;
  /** 上下文窗口（token）。DSH 的 contextWindow；决定上下文能带多长。 */
  contextWindow?: number;
  /** 单次输出上限（token）。DSH 的 maxTokens。 */
  maxTokens?: number;
  /** 温度（DSH 的 temperature），0~2。不填用模型默认。 */
  temperature?: number;
  /**
   * 模型的额外采样参数（DSH 的 samplingParams）—— 原样合并进请求体。
   *
   * 例如 top_p / top_k / repetition_penalty。JSON 对象。
   */
  samplingParams?: Record<string, unknown>;
  /**
   * 模型是否支持推理档位（DSH 的 reasoningEfforts）。
   *
   * 不填 = 按模型名猜（含 reasoner/r1/o1/o3/o4/deepseek-v4 等视为支持）。
   */
  reasoning?: boolean;
  /**
   * 兼容性覆写（DSH 的 compat，pi-ai 的 OpenAICompletionsCompat）。
   *
   * 只挑真正影响请求格式的几项：
   *   thinkingFormat           思考参数怎么发（openai 的 reasoning_effort / deepseek 的 thinking / qwen 的 enable_thinking…）
   *   supportsReasoningEffort 端点认不认 reasoning_effort
   *   supportsUsageInStreaming 流式响应里带不带 token 用量
   */
  compat?: {
    thinkingFormat?: string;
    supportsReasoningEffort?: boolean;
    supportsUsageInStreaming?: boolean;
    /** 用哪个字段传 max tokens（DSH 的 compat.maxTokensField，实测商汤用 max_tokens） */
    maxTokensField?: string;
  };
  /**
   * 提示缓存保留策略（DSH 的 cacheRetention）。
   *
   * none / short / long —— 长对话省钱的关键；不填 = SDK 默认（short）。
   * 端点不支持的话会被忽略，不会报错。
   */
  cacheRetention?: 'none' | 'short' | 'long';
  /**
   * 走安卓原生 HTTP（绕过 WebView 的 CORS 检查）。
   *
   * 为什么需要：有些厂商的端点（实测 SenseNova token.sensenova.cn）的
   * CORS 预检恒返回 404、且不带 Access-Control-Allow-Headers —— 浏览器
   * 里带 Authorization 的 POST 必被拦，报成 `Failed to fetch`；而 curl/Node
   * 不走预检，请求是通的。App 里跑的是 WebView，同样受这个限制。
   *
   * 打开后，这个渠道的请求改走 Capacitor 的原生 HTTP 插件（安卓的原生网络栈），
   * 不受浏览器跨域检查约束。代价：原生 HTTP 返回**完整响应**，不是逐字流式，
   * 模型会思考一会儿再一次性出现（而不是一个字一个字蹦出来）。
   *
   * 只在真机上有效；浏览器里会退回普通 fetch。
   */
  nativeHttp?: boolean;
}

/** 内置渠道。填的时候必须是**公开可用**的地址。 */
export const BUILTIN_CHANNELS: readonly ChannelConfig[] = [
  // 目前留空 —— 等确定可用的公开免费渠道再往里填。形如：
  //
  // {
  //   id: 'free-a',
  //   name: '免费渠道 A',
  //   baseUrl: 'https://example.invalid/v1',
  //   modelIds: ['some-model'],
  //   kind: 'builtin',
  //   unstable: true,
  // },
];

const CHANNELS_KEY = 'channels';

/** 读出用户配置的渠道 */
export async function loadChannels(store: Store): Promise<ChannelConfig[]> {
  const rows = await store.getMeta<ChannelConfig[]>(CHANNELS_KEY);
  return Array.isArray(rows) ? rows : [];
}

export async function saveChannels(store: Store, channels: readonly ChannelConfig[]): Promise<void> {
  await store.setMeta(CHANNELS_KEY, [...channels]);
}

/** 内置渠道 + 用户渠道 */
export function allChannels(userChannels: readonly ChannelConfig[]): ChannelConfig[] {
  return [...BUILTIN_CHANNELS, ...userChannels];
}

// ── 把渠道变成 pi-ai 的 provider ──────────────────────────────

/**
 * 用户填的模型只有一个 id，其它字段我们给合理的默认值。
 *
 * user 渠道的默认值，单位是 token
 * 这几个数是**猜的**：用户随便填一个模型名时，我们无从知道它的真实窗口大小。
 * 所以取值偏保守 —— 宁可少喂一点上下文，也不要请求被 API 拒绝。
 */
const DEFAULT_CONTEXT_WINDOW = 65_536;
const DEFAULT_MAX_TOKENS = 8_192;

export function makeModel(params: {
  modelId: string;
  channelId: string;
  baseUrl: string;
  supportsVision?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  compat?: ChannelConfig['compat'];
  /** 渠道级的自定义头（模型级没有单独的 headers 字段，统一走渠道） */
  headers?: Record<string, string>;
}): Model<'openai-completions'> {
  return {
    id: params.modelId,
    name: params.modelId,
    api: 'openai-completions',
    provider: params.channelId,
    baseUrl: params.baseUrl,
    reasoning: params.reasoning ?? guessReasoning(params.modelId),
    // 默认开启图片：见 ChannelConfig.supportsVision 的说明。
    // 显式传 false 才关掉（纯文本模型 / 端点会因 image_url 报错时）。
    input: params.supportsVision === false ? ['text'] : ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: positive(params.contextWindow, DEFAULT_CONTEXT_WINDOW),
    maxTokens: positive(params.maxTokens, DEFAULT_MAX_TOKENS),
    ...(params.headers !== undefined && Object.keys(params.headers).length > 0
      ? { headers: params.headers }
      : {}),
    ...(params.compat !== undefined && Object.keys(params.compat).length > 0
      ? { compat: params.compat as NonNullable<Model<'openai-completions'>['compat']> }
      : {}),
  };
}

/** 正整数兜底：配置里填 0 / 负数 / NaN 一律回默认，别把 SDK 弄崩 */
function positive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/**
 * 没显式配置推理能力时按模型名猜。
 *
 * DSH 的 reasoning 是显式字段；这里只在用户没关也没开时猜一个 ——
 * 猜错了也不致命（只是 thinking 档位/思考参数是否有），而且用户可以在渠道里覆盖。
 */
function guessReasoning(modelId: string): boolean {
  return /reasoner|reasoning|deepseek[-_]?r1|[-_]o[134](?:[-_]|$)|qwq|thinking|v4\.1|r1/i.test(modelId);
}

export interface ChannelRegistry {
  models: ReturnType<typeof createModels>;
  /** 这个渠道能用吗（配没配 Key。内置/演示渠道不需要 Key） */
  getModel(channelId: string, modelId: string): Model<'openai-completions'> | null;
}

/**
 * 把所有渠道注册成 pi-ai 的 provider。
 *
 * 两类渠道在引擎层是**同一件事** —— 都是 createProvider，只是数据来源不同
 * （一个来自硬编码清单，一个来自用户的数据库）。
 */
export function buildRegistry(
  channels: readonly ChannelConfig[],
  credentials: CredentialStore,
): ChannelRegistry {
  const models = createModels({ credentials });

  for (const channel of channels) {
    const keyless = channel.kind !== 'user';

    models.setProvider(
      createProvider({
        id: channel.id,
        name: channel.name,
        baseUrl: channel.baseUrl,
        auth: {
          apiKey: {
            name: `${channel.name} 的 API Key`,
            // 从凭据存储里取用户填的 Key。取不到就返回 undefined，pi-ai 会报「未配置」，
            // 界面据此提示用户去设置 —— 而不是发一个注定 401 的请求
            resolve: async ({ credential, signal }) => {
              signal.throwIfAborted();
              if (keyless) return { auth: {}, source: '内置渠道（无需 Key）' };
              const key = credential?.key;
              if (key === undefined || key === '') return undefined;
              return { auth: { apiKey: key }, source: '你配置的 Key' };
            },
          },
        },
        models: channel.modelIds.map((modelId) =>
          makeModel({
            modelId,
            channelId: channel.id,
            baseUrl: channel.baseUrl,
            supportsVision: channel.supportsVision,
            contextWindow: channel.contextWindow,
            maxTokens: channel.maxTokens,
            reasoning: channel.reasoning,
            headers: channel.headers,
            compat: channel.compat,
          }),
        ),
        api: openAICompletionsApi(),
      }),
    );
  }

  return {
    models,
    getModel(channelId, modelId) {
      try {
        return models.getModel(channelId, modelId) as Model<'openai-completions'> | null;
      } catch {
        return null;
      }
    },
  };
}
