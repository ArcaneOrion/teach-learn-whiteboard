/**
 * 渠道请求选项的提取测试
 *
 * DSH 的 provider profile 有很多请求级字段；App 里把它们放在渠道配置上，
 * 这里验证「有值才传、没值不传」——传 undefined 会把 SDK 默认盖掉。
 */

import { describe, expect, it } from 'vitest';

import { channelRequestOptions } from './turn';
import type { AppState } from './state';

function stateWith(channel: Record<string, unknown> | undefined): AppState {
  return {
    activeChannelId: 'ch-1',
    userChannels: channel === undefined ? [] : [{ id: 'ch-1', ...channel }],
  } as unknown as AppState;
}

describe('channelRequestOptions', () => {
  it('把渠道上的 timeoutMs / maxRetries / temperature / samplingParams 提取出来', () => {
    const out = channelRequestOptions(
      stateWith({ timeoutMs: 45000, maxRetries: 3, temperature: 0.3, samplingParams: { top_k: 40 } }),
    );
    expect(out).toEqual({ timeoutMs: 45000, maxRetries: 3, temperature: 0.3, samplingParams: { top_k: 40 } });
  });

  it('★ 没配的字段不出现（undefined 会盖掉 SDK 默认）', () => {
    const out = channelRequestOptions(stateWith({ timeoutMs: 45000 }));
    expect(out).toEqual({ timeoutMs: 45000 });
    expect('maxRetries' in out).toBe(false);
    expect('temperature' in out).toBe(false);
  });

  it('maxRetries = 0 是有效值（不重试），不能被当成没填', () => {
    expect(channelRequestOptions(stateWith({ maxRetries: 0 }))).toEqual({ maxRetries: 0 });
  });

  it('找不到当前渠道时返回空对象', () => {
    expect(channelRequestOptions(stateWith(undefined))).toEqual({});
  });
});

describe('channelNativeHttp（原生请求开关）', () => {
  it('渠道勾了 nativeHttp → 该渠道走原生网络', async () => {
    const { channelNativeHttp } = await import('./turn');
    expect(channelNativeHttp(stateWith({ nativeHttp: true }))).toBe(true);
  });

  it('没勾或没有该渠道 → false', async () => {
    const { channelNativeHttp } = await import('./turn');
    expect(channelNativeHttp(stateWith({}))).toBe(false);
    expect(channelNativeHttp(stateWith(undefined))).toBe(false);
  });
});
