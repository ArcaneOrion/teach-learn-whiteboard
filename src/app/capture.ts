/**
 * 截图服务 —— 用户截图与模型截图共用同一条管线
 *
 * 两边的需求完全一样：把**当前这一页**（内容层 + 用户笔迹）拍成图，
 * 立刻存进附件表（这样 App 被杀掉也不丢、搜索里也能找到），
 * 再把图片交给调用方：
 *   · 用户点「📷」→ 变成待发送的截图，跟文字一起发给模型
 *   · 模型调用 capture_page 工具 → 作为工具结果的图片块回给模型
 *
 * **拍整页，而不是只拍当前屏幕**：一页内容可能比屏幕高（真机实测
 * 屏幕 309px、页内容 526px），只拍视口的话，屏幕下方的手写/圈画模型看不到，
 * 用户就会觉得"我明明写了它却不知道"。
 * 所以用 rasterizeBoard(full:true) 把当前页的完整内容拍下来，再按像素上限等比缩小。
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

      const shot = await rasterizeBoard({
        board: view.boardEl,
        viewport: view.scroller,
        full: true,
        // 模型对单图有预算；整页可能比屏幕高好几倍，给到 4M 像素
        // 既不会太大，文字在手机上缩放后还能看清
        maxPixels: 4_000_000,
      });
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
