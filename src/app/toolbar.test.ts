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
import { EventLog } from '../core/events';
import { composeBoard } from '../core/board';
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
  const log = new EventLog({ boardId: 'b1', sessionId: 's1', deviceId: 'dev' });
  log.newPage('user');
  const page2 = log.all[log.all.length - 1]!.id;
  const state = {
    tool: 'pen',
    inkStyle: { color: '#1f2328', size: 4, erase: false },
    board: composeBoard('b1', log.all),
    currentPageId: page2,
    log,
    setStatus: vi.fn(),
  } as unknown as AppState;

  state.recompose = vi.fn(() => {
    state.board = composeBoard('b1', log.all);
  });

  const el = {
    canvas: document.querySelector<HTMLCanvasElement>('#ink')!,
    undoBtn: document.querySelector<HTMLButtonElement>('#undo')!,
    clearBtn: document.querySelector<HTMLButtonElement>('#clear')!,
  } as unknown as AppElements;

  const view = {
    renderer: { redrawAll: vi.fn() },
  } as unknown as BoardView;

  const toolbar = createToolbar(state, el, view);
  return { state, el, toolbar, log, page2 };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('笔迹撤销按钮', () => {
  const stroke = (id: string) => ({
    id,
    color: '#000',
    size: 4,
    erase: false,
    source: 'pen' as const,
    points: [{ x: 1, y: 2, pressure: 0.5, t: 1 }],
  });

  it('★ 点撤销会撤掉当前页最后一笔，并提示还剩几笔', () => {
    const { state, el, log, page2 } = makeHarness();
    log.writeStroke(stroke('s1'), page2);
    log.writeStroke(stroke('s2'), page2);
    state.board = composeBoard('b1', log.all);

    el.undoBtn.click();

    expect(state.board.pages[1]?.strokes.map((s) => s.id)).toEqual(['s1']);
    expect(state.setStatus).toHaveBeenCalledWith('已撤销 1 笔 · 本页还剩 1 笔');
  });

  it('撤销只动当前页，不会误撤别的页', () => {
    const { state, el, log, page2 } = makeHarness();
    log.writeStroke(stroke('other'), undefined);
    log.writeStroke(stroke('s1'), page2);
    state.board = composeBoard('b1', log.all);

    el.undoBtn.click();

    expect(state.board.pages[0]?.strokes.map((s) => s.id)).toEqual(['other']);
    expect(state.board.pages[1]?.strokes).toHaveLength(0);
  });

  it('当前页没笔迹时置灰，按了也不会出错', () => {
    const { state, el, toolbar } = makeHarness();
    toolbar.syncUndo();
    expect(el.undoBtn.disabled).toBe(true);
    // 置灰的按钮 click 不会触发处理器 —— 什么都不发生，也不会崩
    expect(() => el.undoBtn.click()).not.toThrow();
    expect(state.board.pages[1]?.strokes).toHaveLength(0);
  });

  it('有笔迹时按钮可用', () => {
    const { state, el, log, page2, toolbar } = makeHarness();
    log.writeStroke(stroke('s1'), page2);
    state.board = composeBoard('b1', log.all);
    toolbar.syncUndo();
    expect(el.undoBtn.disabled).toBe(false);
  });

  it('能连续撤销多笔（每点一次少一笔）', () => {
    const { state, el, log, page2 } = makeHarness();
    log.writeStroke(stroke('s1'), page2);
    log.writeStroke(stroke('s2'), page2);
    log.writeStroke(stroke('s3'), page2);
    state.board = composeBoard('b1', log.all);

    el.undoBtn.click();
    el.undoBtn.click();
    el.undoBtn.click();

    expect(state.board.pages[1]?.strokes).toHaveLength(0);
  });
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
