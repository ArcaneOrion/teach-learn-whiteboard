/**
 * 持久化 —— 事件落盘 + 会话/板信息的防抖保存
 *
 * 从 main.ts 拆出来。两条通路：
 *   · onNewEvent：EventLog.onAppend 的回调 —— 事件一产生就落盘，
 *     顺带刷新会话活跃时间、板的更新时间、自动同步的「有新东西」信号
 *   · scheduleMetaSave / flushMeta：会话和板记录防抖 1 秒合并写
 */

import type { BoardEvent } from '../core/types';
import type { AppState } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';

export interface AppPersistence {
  onNewEvent: (event: BoardEvent) => Promise<void>;
  scheduleMetaSave: () => void;
  flushMeta: () => Promise<void>;
}

export function createPersistence(
  state: AppState,
  status: StatusBar,
  historyPanel: { isOpen: boolean; reload: () => Promise<void> } | null,
): AppPersistence {
  const META_DEBOUNCE_MS = 1000;
  let metaTimer: number | null = null;

  async function flushMeta(): Promise<void> {
    if (state.store === null || state.session === null || state.boardRecord === null) return;
    if (metaTimer !== null) {
      window.clearTimeout(metaTimer);
      metaTimer = null;
    }
    try {
      await state.store.putSession(state.session);
      await state.store.putBoard(state.boardRecord);
      if (state.saveState === 'pending') state.saveState = 'ok';
    } catch (err) {
      console.error('保存会话/板信息失败：', err);
      state.saveState = 'failed';
    }
    status.scheduleHud();
  }

  function scheduleMetaSave(): void {
    state.saveState = 'pending';
    status.scheduleHud();
    if (metaTimer !== null) return;
    metaTimer = window.setTimeout(() => {
      metaTimer = null;
      void flushMeta();
    }, META_DEBOUNCE_MS);
  }

  async function onNewEvent(event: BoardEvent): Promise<void> {
    const store = state.store;
    if (store === null) return;
    try {
      await store.appendEvents([event]);
      if (state.saveState !== 'pending') state.saveState = 'ok';
    } catch (err) {
      console.error('保存事件失败：', err);
      state.saveState = 'failed';
    }

    // 本机有新内容了 → 让自动同步排一次（会 debounce，连着写不会每笔都发请求）
    state.autoSync?.notifyChange();

    if (state.session !== null) state.session.lastActive = event.createdAt;
    // ⚠️ 只有**属于当前这块板**的事件才更新 boardRecord ——
    //    否则给别的板改名时，会把当前板的"最近更新时间"也带跑偏
    if (state.boardRecord !== null && event.boardId === state.boardRecord.id) {
      state.boardRecord.updatedAt = event.createdAt;
    }
    scheduleMetaSave();

    // 记录面板开着的时候，新内容进来要让它能立刻搜到
    if (historyPanel?.isOpen === true) void historyPanel.reload();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushMeta();
  });

  return { onNewEvent, scheduleMetaSave, flushMeta };
}
