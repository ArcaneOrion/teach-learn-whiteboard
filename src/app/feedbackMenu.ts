/**
 * 长按 AI 写的一块 → 给反馈
 *
 * 从 main.ts 拆出来。
 *
 * 产品文档的取舍：**一个手势就能给** —— 长按弹出三个按钮，不要弹窗、不要填表。
 *
 * 难点：墨迹层（canvas）盖在内容层上面，指针事件全被它接走了，
 * 所以要先用几何判定「看穿」它找到下面的块。
 * （教学平面的 forwardClick 用的是同一招，只是方向相反。）
 */

import type { FeedbackRating } from '../core/types';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { StatusBarFull as StatusBar } from './statusBar';

export interface AppFeedback {
  /** 长按计时开始。挂在 canvas 的 pointerdown 上 */
  beginPress: (x: number, y: number) => void;
  /** pointermove：手指挪了就不算长按（那是在画线） */
  trackMove: (x: number, y: number) => void;
  /** 手指抬起 / 一笔被丢弃 —— 长按判定作废 */
  cancelPress: () => void;
}

const LONG_PRESS_MS = 600;
/** 手指挪动超过这么多像素就不算长按（那是在画线） */
const LONG_PRESS_MOVE_PX = 8;

export function createFeedbackMenu(
  state: AppState,
  el: Pick<AppElements, 'contentEl'>,
  status: StatusBar,
): AppFeedback {
  let pressTimer: number | null = null;
  let pressOrigin: { x: number; y: number } | null = null;

  function cancelPress(): void {
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
    pressOrigin = null;
  }

  function hideFeedbackMenu(): void {
    document.querySelector('#feedback-menu')?.remove();
  }

  /**
   * 找出某个视口坐标落在哪个板面块上。
   *
   * ⚠️ 这里**不能用 `document.elementFromPoint`**，踩过这个坑：
   *   内容层为了把指针事件让给上面的墨迹层，设了 `pointer-events: none`；
   *   而 `elementFromPoint` **会跳过 `pointer-events: none` 的元素** ——
   *   所以它永远看不到那些块，只会返回底下的 .board。
   *   （教学平面的做法是"临时把上层关掉再穿透"，但它那里的内容层本身是可点中的。）
   *
   * 几何判定反而更直接：块是纵向堆叠的、互不重叠，比一下矩形就够了。
   */
  function blockAt(clientX: number, clientY: number): HTMLElement | null {
    const blocks = el.contentEl.querySelectorAll<HTMLElement>('.block');
    for (const block of blocks) {
      const r = block.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return block;
      }
    }
    return null;
  }

  /**
   * 长按期间屏幕上已经落下了一个点 —— 先把它撤掉，
   * 否则「长按给反馈」会顺手在板上点一个墨点。
   */
  function openFeedbackAt(clientX: number, clientY: number): void {
    state.inkHandle?.abort();

    const block = blockAt(clientX, clientY);
    const sourceEventId = block?.dataset['sourceEvent'];

    if (block === null || sourceEventId === undefined) {
      status.setStatus('长按可以对 AI 写的内容表态 —— 这次长按的位置上没有 AI 写的内容');
      return;
    }
    showFeedbackMenu(clientX, clientY, sourceEventId);
  }

  function showFeedbackMenu(clientX: number, clientY: number, sourceEventId: string): void {
    hideFeedbackMenu();

    const menu = document.createElement('div');
    menu.className = 'feedback-menu';
    menu.id = 'feedback-menu';

    const hint = document.createElement('div');
    hint.className = 'feedback-menu__hint';
    hint.textContent = '这一条讲得怎么样？';
    menu.append(hint);

    const options: { rating: FeedbackRating; icon: string; label: string }[] = [
      { rating: 'useful', icon: '👍', label: '有用' },
      { rating: 'useless', icon: '👎', label: '没用' },
      { rating: 'wrong', icon: '❌', label: '讲错了' },
    ];

    for (const option of options) {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.type = 'button';
      btn.textContent = `${option.icon} ${option.label}`;
      btn.addEventListener('click', () => {
        // ⚠️ 现取现用：菜单按钮的回调活得比菜单本身长
        state.log?.giveFeedback(sourceEventId, option.rating);
        hideFeedbackMenu();
        state.recompose();
        status.setStatus(`已记下：这条「${option.label}」。将来记忆系统会用到它。`);
      });
      menu.append(btn);
    }

    // 贴着按下的位置弹，但不超出屏幕
    const WIDTH = 220;
    const HEIGHT = 132;
    menu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - WIDTH - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY + 10, window.innerHeight - HEIGHT))}px`;
    document.body.append(menu);
  }

  /** 长按检测的入口：canvas 的 pointerdown 上调用（pen/eraser 工具时） */
  function beginPress(x: number, y: number): void {
    cancelPress();
    pressOrigin = { x, y };
    pressTimer = window.setTimeout(() => {
      pressTimer = null;
      const at = pressOrigin;
      pressOrigin = null;
      if (at !== null) openFeedbackAt(at.x, at.y);
    }, LONG_PRESS_MS);
  }

  /** pointermove：手指挪了就不算长按（那是在画线）。没在计时时是空操作 */
  function trackMove(x: number, y: number): void {
    if (pressOrigin === null) return;
    const dx = x - pressOrigin.x;
    const dy = y - pressOrigin.y;
    if (dx * dx + dy * dy > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) cancelPress();
  }

  // 点别处或按 Esc 就收起来
  document.addEventListener('pointerdown', (e) => {
    const menu = document.querySelector('#feedback-menu');
    if (menu !== null && !menu.contains(e.target as Node)) hideFeedbackMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideFeedbackMenu();
  });

  return { beginPress, trackMove, cancelPress };
}
