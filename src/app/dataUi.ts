/**
 * 数据与备份面板的接线
 *
 * 从 main.ts 拆出来。导出备份 / 从备份恢复 / 存成图片 / 重置 / 同步配置，
 * 全是「面板要什么，就从 store 和别的模块拿什么」的胶水。
 */

import { DataPanel, type SyncConfig } from '../ui/dataPanel';
import { exportBackup, importBackup, backupToBlob } from '../store/transfer';
import { backupFileName, countCredentials, parseBackup } from '../core/backup';
import { saveBlob } from '../platform/saveFile';
import { rasterizeBoard } from '../ui/rasterize';
import { pageOf } from '../core/board';
import type { Store } from '../store/types';
import type { AppState } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { BoardView } from './boardView';
import type { AppSync } from './syncUi';



export function makeDataPanel(
  state: AppState,
  status: StatusBar,
  view: BoardView,
  sync: AppSync,
  appVersion: string,
): DataPanel {
  const theStore: Store = state.store!; // 调用时机保证 store 已就绪（boot 之后才建面板）

  return new DataPanel({
    stats: async () => {
      const boards = await theStore.listBoards();
      let events = 0;
      let attachments = 0;
      for (const b of boards) {
        events += (await theStore.loadEvents(b.id)).length;
        attachments += (await theStore.listAttachments(b.id)).length;
      }
      const meta = await theStore.allMeta();
      return {
        boards: boards.length,
        sessions: (await theStore.listSessions()).length,
        events,
        attachments,
        attachmentBytes: await theStore.attachmentBytes(),
        credentials: countCredentials(meta),
      };
    },

    onExport: async () => {
      const backup = await exportBackup(theStore, appVersion, Date.now());
      const hint = await saveBlob(backupToBlob(backup), backupFileName(backup.exportedAt));

      if (hint === null) {
        status.setStatus('已取消导出。');
        return null;
      }

      status.setStatus(
        `已导出备份：${backup.data.events.length} 条事件 · ${backup.data.attachments.length} 张截图`,
      );
      return hint;
    },

    parse: (text) => parseBackup(text),

    onImport: async (backup) => {
      const summary = await importBackup(theStore, backup);

      // 导入之后必须重新读一遍 —— 内存里的日志已经不完整了
      window.setTimeout(() => location.reload(), 1200);
      return (
        `已合并：${summary.boards} 块板 · ${summary.sessions} 次会话 · ` +
        `${summary.events} 条事件 · ${summary.attachments} 张截图。正在重新载入…`
      );
    },

    onReset: async () => {
      await theStore.clear();
      location.reload();
    },

    /**
     * 把当前这块板存成一张 PNG。
     *
     * 走的是和「让 AI 看」同一套 rasterize —— 那条路已经踩平了三个坑
     * （CSS 要 CDATA、canvas 要换成位图、生产构建里 CSS 是外链），
     * 没必要再写第二套截图逻辑。
     *
     * 唯一不一样的是**拍多高**：板面底部有 45vh 的留白（给用户在最下面继续写字用），
     * 全拍下来图的下半张全是空白。但**不能去改板面布局**来裁掉它 ——
     * 用户完全可能就在那片留白上写了东西，那样就丢了。
     * 所以这里只是算一个高度告诉截图，板面一动不动。
     */
    onExportImage: async () => {
      if (state.boardRecord === null) return '板还没准备好。';

      const boardTop = view.boardEl.getBoundingClientRect().top;

      // 内容和笔迹的**真实下边界**（取两者更靠下的那个）
      let bottom = 0;
      for (const child of view.contentEl.children) {
        bottom = Math.max(bottom, child.getBoundingClientRect().bottom - boardTop);
      }
      for (const stroke of pageOf(state.board, state.currentPageId).strokes) {
        for (const point of stroke.points) bottom = Math.max(bottom, point.y);
      }
      // 留一点边距，别让最后一行贴着图的边缘
      const height = Math.max(200, Math.ceil(bottom + 40));

      const shot = await rasterizeBoard({
        board: view.boardEl,
        viewport: view.scroller,
        full: true,
        height,
        // 导出可以比"给模型看"清晰得多 —— 用户要存下来、要能看清小字
        maxPixels: 12_000_000,
      });

      const safeTitle = state.boardRecord.title.replace(/[/\\:*?"<>|]/g, '_').slice(0, 40);
      const stamp = new Date().toLocaleDateString('sv-SE'); // sv-SE 刚好是 YYYY-MM-DD
      const hint = await saveBlob(shot.blob, `${safeTitle}-${stamp}.png`);

      if (hint === null) return '已取消，没有保存。';

      const kb = Math.round(shot.blob.size / 1024);
      return `已存成图片：${shot.width}×${shot.height}，${kb} KB。${hint}`;
    },

    // ── 同步 ──────────────────────────────────────────────────
    loadSyncConfig: async () => {
      const saved = await theStore.getMeta<SyncConfig>('syncConfig');
      return saved ?? { baseUrl: '', token: '' };
    },

    saveSyncConfig: async (config) => {
      await theStore.setMeta('syncConfig', config);
      sync.applyAutoSync(config);
    },

    autoSyncStatus: () => sync.describeAutoSync(),

    onSync: async (config) => {
      if (state.deviceId === '') return '这台设备还没有 id，稍后再试。';
      const result = await sync.syncOnce(theStore, config);
      return sync.describeSyncResult(result);
    },
  });
}
