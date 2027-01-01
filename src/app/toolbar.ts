/**
 * 工具栏 —— 笔 / 橡皮 / 颜色 / 粗细 / 撤销 / 清空（按当前页操作）
 *
 * 从 main.ts 拆出来。手机上这一行就是板面的命，所以它只留
 * 「写字时要用的东西」—— 配置项全在面板里，不进来。
 * 分页之后：清空、撤销都只作用于**当前页**。
 */

import { lastStroke, pageOf } from '../core/board';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { BoardView } from './boardView';

export interface AppToolbar {
  /** 把当前工具状态应用到墨迹层（启动时也要调一次） */
  applyTool: () => void;
  /** 撤销「清空」的两步确认上膛（切板时调，不该跨板带着走） */
  disarmClear: () => void;
  /** 按当前页有没有笔迹，刷新撤销按钮的可用状态（每次重画后调用） */
  syncUndo: () => void;
}

function bindRadioGroup(selector: string, onPick: (el: HTMLElement) => void): void {
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of els) {
    el.addEventListener('click', () => {
      for (const other of els) other.classList.remove('is-active');
      el.classList.add('is-active');
      onPick(el);
    });
  }
}

export function createToolbar(state: AppState, el: AppElements, view: BoardView): AppToolbar {
  function applyTool(): void {
    state.inkStyle.erase = state.tool === 'eraser';
    // 手形工具：墨迹层不接指针事件，手指/笔直接落到下面的滚动容器 →
    // 原生单指滑动（带惯性），而不是在板上画线
    el.canvas.classList.toggle('is-panning', state.tool === 'pan');
  }

  bindRadioGroup('[data-tool]', (picked) => {
    const tool = picked.dataset['tool'];
    if (tool === 'pen' || tool === 'eraser' || tool === 'pan') {
      state.tool = tool;
      applyTool();
    }
  });

  bindRadioGroup('[data-color]', (picked) => {
    const c = picked.dataset['color'];
    if (c !== undefined) state.inkStyle.color = c;
  });

  bindRadioGroup('[data-size]', (picked) => {
    const n = Number(picked.dataset['size']);
    if (Number.isFinite(n) && n > 0) state.inkStyle.size = n;
  });

  el.undoBtn.addEventListener('click', () => {
    const theLog = state.log;
    if (theLog === null) return;
    const target = lastStroke(state.board, state.currentPageId);
    if (target === null) {
      state.setStatus('这一页还没有笔迹可以撤销');
      return;
    }
    theLog.undoStroke(target.id, state.currentPageId);
    view.renderer.redrawAll();
    state.recompose();
    const left = pageOf(state.board, state.currentPageId).strokes.length;
    state.setStatus(`已撤销 1 笔 · 本页还剩 ${String(left)} 笔`);
    syncUndo();
  });

  function syncUndo(): void {
    const hasStroke = lastStroke(state.board, state.currentPageId) !== null;
    el.undoBtn.disabled = !hasStroke;
    el.undoBtn.setAttribute('aria-label', hasStroke ? '撤销上一笔' : '没有可撤销的笔迹');
  }

  /**
   * 「清空」的两步确认。
   *
   * ⚠️ 原来这里用的是 `window.confirm`。两个问题：
   *   ① **它会阻塞浏览器自动化** —— 我自己验不了这个按钮（数据面板当初就是
   *      因为这个才改成两步确认的，这里漏了）
   *   ② 和 App 里其它破坏性操作不一致（面板里都是两步确认），
   *      而且原生弹窗在手机上盖住界面、样式也不受控
   *
   * 清空笔迹是不可撤销的（`ink.clear` 是事件，但笔迹本身找不回来），
   * 所以该拦一下 —— 只是不用原生弹窗拦。
   */
  let clearArmed = false;
  let clearTimer: number | null = null;

  function disarmClear(): void {
    clearArmed = false;
    if (clearTimer !== null) {
      window.clearTimeout(clearTimer);
      clearTimer = null;
    }
    el.clearBtn.textContent = '🗑 清空';
    el.clearBtn.classList.remove('btn--danger');
  }

  el.clearBtn.addEventListener('click', () => {
    const theLog = state.log;
    if (theLog === null) return;
    const page = pageOf(state.board, state.currentPageId);
    if (page.strokes.length === 0) return;

    if (!clearArmed) {
      clearArmed = true;
      el.clearBtn.textContent = `再点一次，清空本页 ${String(page.strokes.length)} 笔`;
      el.clearBtn.classList.add('btn--danger');
      // 4 秒没动静就自动撤销"上膛"，免得过一会儿误点
      clearTimer = window.setTimeout(disarmClear, 4000);
      return;
    }

    disarmClear();
    theLog.clearInk(state.currentPageId);
    view.renderer.redrawAll();
    state.recompose();
  });

  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  return { applyTool, disarmClear, syncUndo };
}
