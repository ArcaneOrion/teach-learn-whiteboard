/**
 * 渠道模型能力测试
 *
 * 真实模型实测发现：用户自己配的渠道默认 `input: ['text']`，
 * pi-ai 会直接把图片块丢掉 —— 用户点「让 AI 看」后模型回复"我收不到图"。
 * 而「AI 能看见你的笔迹」是这个产品的核心，所以默认要允许图片。
 */

import { describe, expect, it } from 'vitest';

import { makeModel } from './channels';

describe('makeModel 的视觉能力', () => {
  it('★ 用户渠道默认允许图片输入（否则「让 AI 看」在自建渠道上失效）', () => {
    const model = makeModel({
      modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      channelId: 'ch-user',
      baseUrl: 'https://api-inference.modelscope.cn/v1',
    });
    expect(model.input).toContain('image');
    expect(model.input).toContain('text');
  });

  it('显式 supportsVision:false 才关掉图片（纯文本模型 / 端点不接受 image_url）', () => {
    const model = makeModel({
      modelId: 'text-only',
      channelId: 'ch-user',
      baseUrl: 'https://example.invalid/v1',
      supportsVision: false,
    });
    expect(model.input).toEqual(['text']);
  });
});

describe('DSH 风格的请求配置字段', () => {
  it('contextWindow / maxTokens / reasoning / headers 会反映到 Model 上', () => {
    const model = makeModel({
      modelId: 'my-model',
      channelId: 'ch-user',
      baseUrl: 'https://example.invalid/v1',
      contextWindow: 1048576,
      maxTokens: 32768,
      reasoning: true,
      headers: { 'X-Api-Version': '2024-01-01' },
    });
    expect(model.contextWindow).toBe(1048576);
    expect(model.maxTokens).toBe(32768);
    expect(model.reasoning).toBe(true);
    expect(model.headers).toEqual({ 'X-Api-Version': '2024-01-01' });
  });

  it('没配的值用默认（contextWindow 65536 / maxTokens 8192），不会因为 0 弄崩', () => {
    const model = makeModel({
      modelId: 'my-model',
      channelId: 'ch-user',
      baseUrl: 'https://example.invalid/v1',
      contextWindow: 0,
      maxTokens: -1,
    });
    expect(model.contextWindow).toBe(65536);
    expect(model.maxTokens).toBe(8192);
  });

  it('没显式配置 reasoning 时按模型名猜', () => {
    const r1 = makeModel({ modelId: 'deepseek-reasoner', channelId: 'c', baseUrl: 'https://x' });
    const plain = makeModel({ modelId: 'gpt-4o-mini', channelId: 'c', baseUrl: 'https://x' });
    expect(r1.reasoning).toBe(true);
    expect(plain.reasoning).toBe(false);
  });
});

describe('compat 兼容覆写', () => {
  it('compat 会传到 Model 上（思考格式 / reasoning_effort）', () => {
    const model = makeModel({
      modelId: 'sensenova-6.9-flash',
      channelId: 'c',
      baseUrl: 'https://token.sensenova.cn/v1',
      compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: false },
    });
    expect(model.compat?.thinkingFormat).toBe('deepseek');
    expect(model.compat?.supportsReasoningEffort).toBe(false);
  });

  it('不配 compat 时不带这个字段（让 pi-ai 自己按 URL 猜）', () => {
    const model = makeModel({ modelId: 'm', channelId: 'c', baseUrl: 'https://x/v1' });
    expect(model.compat).toBeUndefined();
  });
});
