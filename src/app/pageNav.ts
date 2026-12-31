/**
 * 页导航 —— 前后翻页 / 新开一页
 *
 * 只负责「哪一页是当前页」这一个小状态和顶上那排按钮：
 *   · 模型开新页（page.create 事件）和用户点「＋」都走同一条路
 *   · 切换时先撤掉正在画的那一笔，避免一页的笔迹漏到下一页
 *   · 真正的折叠、重画由回调交给 BoardView，页导航不碰渲染细节
 */

import type { AppState } from './state';
import type { AppElements } from './elements';

export interface PageNavHooks {
  /** 切换/新开页后重新折叠、重画 */
  rerender: () => void;
  /** 笔迹画布随后重画 */
  redrawInk: () => void;
}

export interface AppPageNav {
  /** 切到某一页（外部调用：搜索定位、模型翻页） */
  show: (pageId: string) => void;
  next: () => void;
  prev: () => void;
  /** 新建一页并切过去；至少得有日志才生效 */
  create: () => boolean;
  /** 按当前状态刷新按钮与页码 */
  sync: () => void;
}

export function createPageNav(
  state: AppState,
  el: Pick<
    AppElements,
    'pagePrevBtn' | 'pageNextBtn' | 'pageNewBtn' | 'pageIndicator' | 'scroller'
  >,
  hooks: PageNavHooks,
): AppPageNav {
  function currentIndex(): number {
    const index = state.board.pages.findIndex((p) => p.id === state.currentPageId);
    return index === -1 ? 0 : index;
  }

  function sync(): void {
    const pages = state.board.pages;
    const index = currentIndex();
    el.pageIndicator.textContent = `${String(index + 1)} / ${String(pages.length)}`;
    el.pagePrevBtn.disabled = index <= 0;
    el.pageNextBtn.disabled = index >= pages.length - 1;
    el.pageNewBtn.setAttribute('aria-label', '新开一页');
    el.pagePrevBtn.setAttribute('aria-label', '上一页');
    el.pageNextBtn.setAttribute('aria-label', '下一页');
    el.pageIndicator.setAttribute('aria-current', 'page');
  }

  function show(pageId: string): void {
    if (pageId === state.currentPageId) {
      sync();
      return;
    }
    if (!state.board.pages.some((p) => p.id === pageId)) return;
    // 正在画的那一笔不能跟着跨页；它本来就还没落进事件日志
    state.inkHandle?.abort();
    state.currentPageId = pageId;
    state.onPageChanged();
    hooks.rerender();
    hooks.redrawInk();
    // 新的一页从顶上开始看，别带着上一页的滚动位置
    el.scroller.scrollTop = 0;
  }

  function next(): void {
    const index = currentIndex();
    const nextPage = state.board.pages[index + 1];
    if (nextPage !== undefined) show(nextPage.id);
  }

  function prev(): void {
    const index = currentIndex();
    const prevPage = state.board.pages[index - 1];
    if (prevPage !== undefined) show(prevPage.id);
  }

  function create(): boolean {
    const theLog = state.log;
    if (theLog === null) return false;
    state.inkHandle?.abort();
    const event = theLog.newPage('user');
    // 事件一进日志，折叠结果里就会多一页；先记下 id，再让 BoardView 折叠
    state.currentPageId = event.id;
    state.onPageChanged();
    hooks.rerender();
    hooks.redrawInk();
    el.scroller.scrollTop = 0;
    return true;
  }

  el.pagePrevBtn.addEventListener('click', prev);
  el.pageNextBtn.addEventListener('click', next);
  el.pageNewBtn.addEventListener('click', () => {
    create();
  });

  return { show, next, prev, create, sync };
}
