/** @vitest-environment jsdom */

/**
 * 工具栏「手形拖动」的测试
 *
 * 真机实测：墨迹层铺满整页，单指触摸默认被当成写字 —— 想往下看一屏内容，
 * 结果越滑越画。所以加了一个显式的「✋ 单指拖动」工具。
 * 这里钉住：切到手形工具时，墨迹层放掉指针事件（事件落到下面的滚动容器），
 * 切回笔/橡皮时再把写字状态恢复。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createToolbar } from './toolbar';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { BoardView } from './boardView';

function makeDom() {
  document.body.innerHTML = `
    <button data-tool="pen" class="rail__btn is-active"></button>
    <button data-tool="eraser" class="rail__btn"></button>
    <button data-tool="pan" class="rail__btn"></button>
    <button data-color="#1f2328" class="swatch is-active"></button>
    <button data-size="4" class="btn is-active"></button>
    <button id="undo"></button>
    <button id="clear"></button>
    <canvas id="ink"></canvas>
  `;
}

function makeHarness() {
  makeDom();
  const state = {
    tool: 'pen',
    inkStyle: { color: '#1f2328', size: 4, erase: false },
    board: { pages: [{ id: 'p1', blocks: [], strokes: [] }] },
    currentPageId: 'p1',
    log: null,
  } as unknown as AppState;

  const el = {
    canvas: document.querySelector<HTMLCanvasElement>('#ink')!,
    undoBtn: document.querySelector<HTMLButtonElement>('#undo')!,
    clearBtn: document.querySelector<HTMLButtonElement>('#clear')!,
  } as unknown as AppElements;

  const view = {
    renderer: { redrawAll: vi.fn() },
  } as unknown as BoardView;

  const toolbar = createToolbar(state, el, view);
  return { state, el, toolbar };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('单指拖动工具', () => {
  it('切到手形工具 → 墨迹层加 is-panning（指针事件落到滚动容器）', () => {
    const { state, el, toolbar } = makeHarness();
    toolbar.applyTool();
    expect(el.canvas.classList.contains('is-panning')).toBe(false);

    document.querySelector<HTMLButtonElement>('[data-tool="pan"]')?.click();

    expect(state.tool).toBe('pan');
    expect(el.canvas.classList.contains('is-panning')).toBe(true);
    expect(state.inkStyle.erase).toBe(false);
  });

  it('切回笔 → 去掉 is-panning，恢复写字', () => {
    const { state, el } = makeHarness();
    document.querySelector<HTMLButtonElement>('[data-tool="pan"]')?.click();
    document.querySelector<HTMLButtonElement>('[data-tool="pen"]')?.click();

    expect(state.tool).toBe('pen');
    expect(el.canvas.classList.contains('is-panning')).toBe(false);
    expect(state.inkStyle.erase).toBe(false);
  });

  it('手形工具下切到橡皮仍能正确切工具', () => {
    const { state, el } = makeHarness();
    document.querySelector<HTMLButtonElement>('[data-tool="pan"]')?.click();
    document.querySelector<HTMLButtonElement>('[data-tool="eraser"]')?.click();

    expect(state.tool).toBe('eraser');
    expect(state.inkStyle.erase).toBe(true);
    expect(el.canvas.classList.contains('is-panning')).toBe(false);
  });
});
