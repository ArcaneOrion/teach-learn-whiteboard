/**
 * 截图服务 —— 用户截图与模型截图共用同一条管线
 *
 * 两边的需求完全一样：把**当前这一页**（内容层 + 用户笔迹）拍成图，
 * 立刻存进附件表（这样 App 被杀掉也不丢、搜索里也能找到），
 * 再把图片交给调用方：
 *   · 用户点「📷」→ 变成待发送的截图，跟文字一起发给模型
 *   · 模型调用 capture_page 工具 → 作为工具结果的图片块回给模型
 *
 * 只拍当前这一页，不拍整块长板 —— 一页一屏，所见即所得，
 * 用户圈住的那一块本来就在这一屏里。
 */

import { rasterizeBoard } from '../ui/rasterize';
import { makeId } from '../store/types';
import type { AppState } from './state';
import type { BoardView } from './boardView';

export interface CapturedPage {
  attachmentId: string;
  blob: Blob;
  mime: string;
  width: number;
  height: number;
}

export interface CaptureService {
  /** 拍下当前这一页并存进附件表。失败抛错（调用方负责转成人话） */
  captureCurrentPage: () => Promise<CapturedPage>;
}

export function createCaptureService(state: AppState, view: BoardView): CaptureService {
  let running = false;

  async function captureCurrentPage(): Promise<CapturedPage> {
    // 同时拍两张会把画布和附件表搅在一起 —— 后一次等前一次结束
    if (running) throw new Error('正在拍上一张，稍等一下');
    running = true;
    try {
      const theStore = state.store;
      const session = state.session;
      if (theStore === null || session === null || state.boardId === '') {
        throw new Error('白板还在启动');
      }

      const shot = await rasterizeBoard({ board: view.boardEl, viewport: view.scroller });
      const mime = shot.blob.type === '' ? 'image/png' : shot.blob.type;
      const attachmentId = makeId('att');

      await theStore.putAttachment(
        {
          id: attachmentId,
          userId: 'local',
          sessionId: session.id,
          boardId: state.boardId,
          kind: 'snapshot',
          mime,
          bytes: shot.blob.size,
          width: shot.width,
          height: shot.height,
          caption: null,
          createdAt: Date.now(),
        },
        shot.blob,
      );

      return { attachmentId, blob: shot.blob, mime, width: shot.width, height: shot.height };
    } finally {
      running = false;
    }
  }

  return { captureCurrentPage };
}
