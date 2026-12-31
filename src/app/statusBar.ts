/**
 * 状态条 + 调试读数（HUD）
 *
 * 从 main.ts 拆出来的两件事：
 *   · setStatus —— 状态条上那行字（给用户看的）
 *   · HUD —— 板面上那行调试读数（存储/事件数/笔画/压感/DPR…）
 *
 * HUD 的数据来源全在 AppState 里，所以这个模块只依赖 state + elements。
 */

import type { AppState } from './state';
import type { AppElements } from './elements';
import { sessionDuration } from '../core/session';
import { pageOf, totalPoints } from '../core/board';

/** 开发构建里默认显示 HUD；生产构建默认关（它浮在板面上，会挡内容） */
export const IS_DEV_BUILD = import.meta.env.MODE !== 'production';

export interface AppStatus {
  setStatus: (text: string) => void;
}

/**
 * createStatusBar 的完整返回形状在文件末尾定义（`StatusBarFull`）。
 */
export function createStatusBar(state: AppState, el: Pick<AppElements, 'statusEl' | 'hud'>) {
  // ── 调试读数 ────────────────────────────────────────────────

  interface Stats {
    source: string;
    pressure: number;
  }

  const stats: Stats = { source: '—', pressure: 0 };
  let hudScheduled = false;

  function paintHud(): void {
    const dpr = window.devicePixelRatio || 1;
    const session = state.session;
    const mins = session === null ? 0 : Math.floor(sessionDuration(session) / 60000);
    const page = pageOf(state.board, state.currentPageId);
    const pageIndex = Math.max(1, state.board.pages.findIndex((p) => p.id === state.currentPageId) + 1);
    el.hud.textContent = [
      `存储 ${state.persistent ? 'IndexedDB' : '内存(不保存)'}`,
      state.saveState === 'failed' ? '⚠ 保存失败' : state.saveState === 'pending' ? '保存中…' : '已保存',
      `会话 ${session?.id.slice(-6) ?? '—'} · ${mins} 分`,
      `事件 ${state.log?.all.length ?? 0}`,
      `页 ${String(pageIndex)}/${String(state.board.pages.length)}`,
      `本页笔画 ${String(page.strokes.length)}`,
      `本页块 ${String(page.blocks.length)}`,
      `总采样点 ${totalPoints(state.board)}`,
      `设备 ${stats.source}`,
      `压感 ${stats.pressure.toFixed(2)}`,
      `DPR ${dpr.toFixed(2)}`,
    ].join(' · ');
  }

  function scheduleHud(): void {
    if (hudScheduled) return;
    hudScheduled = true;
    requestAnimationFrame(() => {
      hudScheduled = false;
      paintHud();
    });
  }

  function setStatus(text: string): void {
    el.statusEl.textContent = text;
    // 状态条只有一行，长信息会被省略号截断 —— 完整内容挂在 title 上，悬停能看全。
    // 顺便把「点一下开关调试读数」这个隐藏操作也写进去，否则没人发现得了。
    el.statusEl.title = text === '' ? '点一下显示/隐藏调试读数' : `${text}\n（点一下显示/隐藏调试读数）`;
  }

  /** 墨迹输入回调用它更新「设备 / 压感」两个读数 */
  function reportInput(source: string, pressure: number): void {
    stats.source = source;
    stats.pressure = pressure;
    scheduleHud();
  }

  return { setStatus, scheduleHud, paintHud, reportInput };
}



/**
 * HUD 开关按钮（在菜单里）。
 *
 * ★ 开关从「点状态条文字」挪到了菜单里，两个原因：
 *   ① 状态条文字现在能横向滑了（长错误信息要看得全），
 *      再让"点一下"去切换它会打架 —— 用户想滑，结果把读数开关了；
 *   ② 那个交互本来就是隐形的，没人猜得到。
 *
 * 按钮上要显出「现在是开还是关」—— 它是自绘的按钮，不像 checkbox 自带状态，
 * 不标出来用户不知道点没点上。
 */
export function bindHudToggle(el: Pick<AppElements, 'hud' | 'hudToggleBtn'>): void {
  function paintHudToggle(): void {
    el.hudToggleBtn.classList.toggle('is-on', !el.hud.hidden);
    el.hudToggleBtn.setAttribute('aria-pressed', String(!el.hud.hidden));
  }

  el.hudToggleBtn.addEventListener('click', () => {
    el.hud.hidden = !el.hud.hidden;
    paintHudToggle();
  });

  paintHudToggle();
}

/** createStatusBar 的完整返回形状（setStatus + HUD 相关方法） */
export type StatusBarFull = ReturnType<typeof createStatusBar>;
