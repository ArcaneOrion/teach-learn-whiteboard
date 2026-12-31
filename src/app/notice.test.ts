/** @vitest-environment jsdom */

/**
 * AI 改写提示：模型动了这一页，用户必须看得见；但它是提示，不是确认框。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAiNotice } from './notice';

afterEach(() => {
  vi.useRealTimers();
});

describe('AI 操作轻提示', () => {
  it('显示一句话，几秒后自动收起', () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    el.hidden = true;
    const notice = createAiNotice(el);

    notice.show('AI 改写了本页的「例题」');
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe('AI 改写了本页的「例题」');

    vi.advanceTimersByTime(2800);
    expect(el.hidden).toBe(true);
  });

  it('可以把提示当纯文本，不把模型给的区域名解析成 HTML', () => {
    const el = document.createElement('div');
    const notice = createAiNotice(el);
    notice.show('<img src=x onerror=alert(1)>');

    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('连续提示会重置消失时间，不会被前一条的计时提前收起', () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    const notice = createAiNotice(el);

    notice.show('第一条');
    vi.advanceTimersByTime(2000);
    notice.show('第二条');
    vi.advanceTimersByTime(1000);
    expect(el.hidden).toBe(false);

    vi.advanceTimersByTime(1800);
    expect(el.hidden).toBe(true);
  });
});
