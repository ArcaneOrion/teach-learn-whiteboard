/**
 * DOM 元素清单 —— 原来散在 main.ts 顶层的那些 `must('#xxx')`。
 *
 * 集中在一个模块的意义：它是全 App 唯一「按 id 找元素」的地方，
 * index.html 改 id 时只改这里；其余模块只拿元素引用，不认识选择器。
 */

export function must<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (el === null) throw new Error(`找不到元素：${selector}`);
  return el;
}

export interface AppElements {
  canvas: HTMLCanvasElement;
  scroller: HTMLElement;
  boardEl: HTMLElement;
  contentEl: HTMLElement;
  pagePrevBtn: HTMLButtonElement;
  pageNextBtn: HTMLButtonElement;
  pageNewBtn: HTMLButtonElement;
  pageIndicator: HTMLElement;
  aiNotice: HTMLElement;
  drawerEl: HTMLElement;
  drawerCloseBtn: HTMLButtonElement;
  composeToggleBtn: HTMLButtonElement;
  /** 右侧竖条上的「拍下当前页」 */
  captureNowBtn: HTMLButtonElement;
  hud: HTMLElement;
  statusEl: HTMLElement;
  undoBtn: HTMLButtonElement;
  clearBtn: HTMLButtonElement;
  sayInput: HTMLTextAreaElement;
  sendBtn: HTMLButtonElement;
  lookBtn: HTMLButtonElement;
  pendingBar: HTMLElement;
  pendingThumb: HTMLImageElement;
  pendingClearBtn: HTMLButtonElement;
  choiceBar: HTMLElement;
  channelSelect: HTMLSelectElement;
  openSettingsBtn: HTMLButtonElement;
  openHistoryBtn: HTMLButtonElement;
  openDataBtn: HTMLButtonElement;
  openMaterialsBtn: HTMLButtonElement;
  openBoardsBtn: HTMLButtonElement;
  menuDialog: HTMLDialogElement;
  openMenuBtn: HTMLButtonElement;
  closeMenuBtn: HTMLButtonElement;
  openTranscriptBtn: HTMLButtonElement;
  hudToggleBtn: HTMLButtonElement;
}

export function getElements(): AppElements {
  return {
    canvas: must<HTMLCanvasElement>('#ink'),
    scroller: must<HTMLElement>('#scroller'),
    boardEl: must<HTMLElement>('#board'),
    contentEl: must<HTMLElement>('#content'),
    pagePrevBtn: must<HTMLButtonElement>('#page-prev'),
    pageNextBtn: must<HTMLButtonElement>('#page-next'),
    pageNewBtn: must<HTMLButtonElement>('#page-new'),
    pageIndicator: must<HTMLElement>('#page-indicator'),
    aiNotice: must<HTMLElement>('#ai-notice'),
    drawerEl: must<HTMLElement>('#drawer'),
    drawerCloseBtn: must<HTMLButtonElement>('#drawer-close'),
    composeToggleBtn: must<HTMLButtonElement>('#compose-toggle'),
    captureNowBtn: must<HTMLButtonElement>('#capture-now'),
    hud: must<HTMLElement>('#hud'),
    statusEl: must<HTMLElement>('#status'),
    undoBtn: must<HTMLButtonElement>('#undo'),
    clearBtn: must<HTMLButtonElement>('#clear'),
    sayInput: must<HTMLTextAreaElement>('#say'),
    sendBtn: must<HTMLButtonElement>('#send'),
    lookBtn: must<HTMLButtonElement>('#look'),
    pendingBar: must<HTMLElement>('#pending'),
    pendingThumb: must<HTMLImageElement>('#pending-thumb'),
    pendingClearBtn: must<HTMLButtonElement>('#pending-clear'),
    choiceBar: must<HTMLElement>('#choicebar'),
    channelSelect: must<HTMLSelectElement>('#channel'),
    openSettingsBtn: must<HTMLButtonElement>('#open-settings'),
    openHistoryBtn: must<HTMLButtonElement>('#open-history'),
    openDataBtn: must<HTMLButtonElement>('#open-data'),
    openMaterialsBtn: must<HTMLButtonElement>('#open-materials'),
    openBoardsBtn: must<HTMLButtonElement>('#open-boards'),
    menuDialog: must<HTMLDialogElement>('#menu'),
    openMenuBtn: must<HTMLButtonElement>('#open-menu'),
    closeMenuBtn: must<HTMLButtonElement>('#close-menu'),
    openTranscriptBtn: must<HTMLButtonElement>('#open-transcript'),
    hudToggleBtn: must<HTMLButtonElement>('#toggle-hud'),
  };
}
