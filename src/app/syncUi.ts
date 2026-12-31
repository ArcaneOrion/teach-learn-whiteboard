/**
 * 同步 —— 手动 + 自动
 *
 * 从 main.ts 拆出来。手动（数据面板里的「立即同步」）和自动
 * （AutoSync 调度器）走的是同一条 runSync 通路。
 */

import { HttpTransport } from '../sync/httpTransport';
import { runSync, type SyncResult } from '../sync/syncEngine';
import { AutoSync } from '../sync/autoSync';
import type { Store } from '../store/types';
import type { SyncConfig } from '../ui/dataPanel';
import type { AppState } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { BoardView } from './boardView';

/** 同步设置存在 meta 里的键名 */
export const SYNC_CONFIG_KEY = 'syncConfig';

export interface AppSync {
  syncOnce: (theStore: Store, config: SyncConfig) => Promise<SyncResult>;
  describeSyncResult: (result: SyncResult) => string;
  describeAutoSync: () => string;
  applyAutoSync: (config: SyncConfig) => void;
}

export function createSyncUi(
  state: AppState,
  status: StatusBar,
  view: BoardView,
): AppSync {
  /** 跑一次同步（手动和自动走的是同一条路） */
  async function syncOnce(theStore: Store, config: SyncConfig): Promise<SyncResult> {
    const transport = new HttpTransport({
      baseUrl: config.baseUrl,
      ...(config.token === '' ? {} : { token: config.token }),
    });
    return runSync({ store: theStore, transport, deviceId: state.deviceId });
  }

  function describeSyncResult(result: SyncResult): string {
    const parts = [`推上去 ${result.pushed} 条`];
    if (result.merged > 0) parts.push(`拉回来 ${result.merged} 条新的`);
    else parts.push('没有新的要拉回来');
    if (result.boardsAdded > 0) parts.push(`多出 ${result.boardsAdded} 块板`);
    return `同步完成：${parts.join('，')}。`;
  }

  /**
   * 同步完之后，把当前这块板的视图刷成最新的。
   *
   * ⚠️ 这里**不能重载页面**（原来的手动同步就是重载的）：
   * 自动同步在后台跑，用户可能正在写字或者读一半 ——
   * 把整个页面刷掉是绝对不能接受的。改成就地重画。
   *
   * 但**不动对话上下文**：那会莫名其妙地把用户正在进行的对话清空。
   * 系统提示词每一轮都会按最新的板面重新生成，所以模型不会看到过时的板面。
   */
  async function refreshBoardInPlace(): Promise<void> {
    const theStore = state.store;
    if (theStore === null || state.boardId === '' || state.log === null) return;

    const events = await theStore.loadEvents(state.boardId);
    if (events.length === state.log.all.length) return; // 没变化，别白重画

    // ⚠️ 现取现用：state.log 是会被切板换掉的，绝不能缓存旧的
    state.log = state.makeLogFor(state.boardId, events);
    state.recompose();
    view.renderer.redrawAll();
  }

  /** 给用户看的自动同步状态 */
  function describeAutoSync(): string {
    const last = state.autoSync?.lastSyncAt ?? null;
    if (!state.autoSync?.isRunning) return '自动同步关着 —— 只能自己点「立即同步」。';
    if (last === null) return '自动同步开着，还没成功同步过。';
    return `自动同步开着 · 上次成功：${describeLastSync(last)}`;
  }

  function describeLastSync(at: number): string {
    const minutes = Math.floor((Date.now() - at) / 60000);
    if (minutes < 1) return '刚刚';
    if (minutes < 60) return `${String(minutes)} 分钟前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${String(hours)} 小时前`;
    return `${String(Math.floor(hours / 24))} 天前`;
  }

  /**
   * 按配置开/关自动同步。
   *
   * 没填地址 → 不开；用户关掉了 → 不开。其它情况开着。
   */
  function applyAutoSync(config: SyncConfig): void {
    const shouldRun = config.baseUrl.trim() !== '' && (config.auto ?? true);

    if (!shouldRun) {
      state.autoSync?.stop();
      state.autoSync = null;
      return;
    }

    if (state.autoSync !== null && state.autoSync.isRunning) return; // 已经在跑，别重装

    const theStore = state.store;
    if (theStore === null) return;

    state.autoSync = new AutoSync({
      sync: async () => {
        const result = await syncOnce(theStore, config);
        if (result.merged > 0) await refreshBoardInPlace();
        return { pushed: result.pushed, pulled: result.pulled, merged: result.merged };
      },
      // 失败安静处理 —— 离线是常态，不该弹错，也不该把自动同步关掉
      onError: (err) => {
        console.warn('自动同步失败（下次还会试）：', err);
      },
      shouldContinueAfterError: (err) => {
        // 口令不对 / 地址不对这种是配置问题，重试一万次也没用
        const message = err instanceof Error ? err.message : String(err);
        const permanent = /401|403|只能用英文字母/.test(message);
        if (permanent) {
          status.setStatus(`自动同步已停：${message}`);
          return false;
        }
        return true;
      },
    });

    state.autoSync.start();
    void state.autoSync.runNow('启动');
  }

  return { syncOnce, describeSyncResult, describeAutoSync, applyAutoSync };
}
