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
