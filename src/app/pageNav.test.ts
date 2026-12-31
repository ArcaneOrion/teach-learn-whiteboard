/** @vitest-environment jsdom */

/**
 * 翻页 / 新开一页的交互测试
 *
 * 这些都是手机横屏上最容易点的按钮，所以不仅要验"状态对了"，
 * 还要验「上一页/下一页到边界时禁用」「翻页会撤掉画到一半的笔」。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createPageNav } from './pageNav';
import type { AppState } from './state';

function makeHarness() {
  const prev = document.createElement('button');
  const next = document.createElement('button');
  const add = document.createElement('button');
  const indicator = document.createElement('span');
  const scroller = document.createElement('div');

  const state = {
    currentPageId: 'p1',
    board: {
      boardId: 'b1',
      title: '板',
      pages: [
        { id: 'p1', title: null, blocks: [], strokes: [] },
        { id: 'p2', title: null, blocks: [], strokes: [] },
      ],
      choices: null,
      snapshots: [],
      feedback: {},
    },
    log: { newPage: vi.fn(() => ({ id: 'p3' })) },
    inkHandle: { abort: vi.fn() },
    onPageChanged: vi.fn(),
  } as unknown as AppState;

  const hooks = {
    rerender: vi.fn(),
    redrawInk: vi.fn(),
  };

  const nav = createPageNav(
    state,
    { pagePrevBtn: prev, pageNextBtn: next, pageNewBtn: add, pageIndicator: indicator, scroller },
    hooks,
  );

  return { state, el: { prev, next, add, indicator, scroller }, hooks, nav };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('页导航', () => {
  it('第一页时上一页禁用，下一页可用', () => {
    const { nav, el } = makeHarness();
    nav.sync();
    expect(el.indicator.textContent).toBe('1 / 2');
    expect(el.prev.disabled).toBe(true);
    expect(el.next.disabled).toBe(false);
  });

  it('点下一页会切页、撤掉正在画的笔、重画，并把滚动位置归零', () => {
    const { el, state, hooks } = makeHarness();
    el.scroller.scrollTop = 300;
    el.next.click();

    expect(state.currentPageId).toBe('p2');
    expect(state.inkHandle!.abort).toHaveBeenCalled();
    expect(state.onPageChanged).toHaveBeenCalled();
    expect(hooks.rerender).toHaveBeenCalled();
    expect(hooks.redrawInk).toHaveBeenCalled();
    expect(el.scroller.scrollTop).toBe(0);
  });

  it('最后一页时下一页禁用，上一页可用', () => {
    const { nav, el, state } = makeHarness();
    state.currentPageId = 'p2';
    nav.sync();
    expect(el.indicator.textContent).toBe('2 / 2');
    expect(el.prev.disabled).toBe(false);
    expect(el.next.disabled).toBe(true);
  });

  it('点「＋」新开一页：记一条 page.create，并切到新页', () => {
    const { el, state, hooks } = makeHarness();
    el.add.click();

    expect(state.log?.newPage).toHaveBeenCalledWith('user');
    expect(state.currentPageId).toBe('p3');
    expect(state.onPageChanged).toHaveBeenCalled();
    expect(hooks.rerender).toHaveBeenCalled();
    expect(hooks.redrawInk).toHaveBeenCalled();
  });

  it('切到不存在的页是空操作，不会把当前页弄丢', () => {
    const { nav, state, hooks } = makeHarness();
    nav.show('nope');
    expect(state.currentPageId).toBe('p1');
    expect(hooks.rerender).not.toHaveBeenCalled();
  });
});
