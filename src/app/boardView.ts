/**
 * 板面视图 —— 一页内容层 + 墨迹层的重画与尺寸同步
 *
 * 只显示当前页（state.currentPageId），不再把整块板无限向下铺：
 * 手机横屏一次只看一屏，翻页由 pageNav 管。
 * recompose 是「事件日志变了 → 当前页长什么样」的唯一入口，
 * 所以模型改写当前页、用户写字、翻页、切板全走这一条。
 */

import { composeBoard, pageOf, startupPage, type BoardState } from '../core/board';
import { InkRenderer } from '../ink/renderer';
import type { ContentLayer } from '../ui/contentLayer';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { StatusBarFull as StatusBar } from './statusBar';
import { createPageNav, type AppPageNav } from './pageNav';

export interface BoardView {
  renderer: InkRenderer;
  /** 重新折叠事件日志，把当前页同步给内容层 + 墨迹层 + 选项条 + 页码 */
  recompose: () => void;
  syncSize: () => void;
  /** 跳到某一页（搜索定位 / 模型翻页用） */
  showPage: (pageId: string) => void;
  pageNav: AppPageNav;
  /** 内容层元素（长按反馈、检索定位要用） */
  contentEl: HTMLElement;
  /** 板面元素（截图要用） */
  boardEl: HTMLElement;
  /** 滚动容器（截图要用） */
  scroller: HTMLElement;
}

export function createBoardView(
  state: AppState,
  el: Pick<
    AppElements,
    | 'canvas'
    | 'scroller'
    | 'boardEl'
    | 'contentEl'
    | 'pagePrevBtn'
    | 'pageNextBtn'
    | 'pageNewBtn'
    | 'pageIndicator'
    | 'scroller'
  >,
  content: ContentLayer,
  status: StatusBar,
  paintChoices: () => void,
): BoardView {
  const renderer = new InkRenderer(el.canvas, () => pageOf(state.board, state.currentPageId).strokes);

  // pageNav 在 recompose 之后才需要 sync，所以先用可变的引用打破循环
  let pageNav: AppPageNav | null = null;

  /** 重新折叠并把当前页同步给两层 */
  function recompose(): void {
    if (state.log === null) return;
    const board: BoardState = composeBoard(state.boardId, state.log.all);
    state.board = board;

    // 选中的页没了（切板、从别处同步回来的旧日志还没这一页）→ 落到最后有内容的一页
    if (!board.pages.some((p) => p.id === state.currentPageId)) {
      state.currentPageId = startupPage(board).id;
    }
    // 模型当前写的页不在折叠结果里时，同样退到最后一页，
    // 避免首次写入一个还不存在的 pageId 被 pageOf 悄悄塞进第一页。
    if (!board.pages.some((p) => p.id === state.aiPageId)) {
      state.aiPageId = state.currentPageId;
    }

    const page = pageOf(board, state.currentPageId);
    content.render(page.blocks, board.feedback, {
      showHint: page.blocks.length === 0 && page.strokes.length === 0,
    });
    pageNav?.sync();
    paintChoices();
    status.scheduleHud();
  }

  function syncSize(): void {
    const rect = el.boardEl.getBoundingClientRect();
    renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
    status.scheduleHud();
  }

  new ResizeObserver(syncSize).observe(el.boardEl);
  window.addEventListener('resize', syncSize);
  window.addEventListener('orientationchange', syncSize);

  function showPage(pageId: string): void {
    pageNav?.show(pageId);
  }

  pageNav = createPageNav(state, el, {
    rerender: () => {
      recompose();
    },
    redrawInk: () => {
      renderer.redrawAll();
      syncSize();
    },
  });
  state.showPage = showPage;

  return {
    renderer,
    recompose,
    syncSize,
    showPage,
    pageNav,
    contentEl: el.contentEl,
    boardEl: el.boardEl,
    scroller: el.scroller,
  };
}
