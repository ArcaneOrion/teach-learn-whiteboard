/**
 * 入口 —— 组合根（composition root）
 *
 * 原来 2123 行的 main.ts 已经拆进 src/app/（见下面那串清单）。
 * 这个文件现在只做一件事：按依赖顺序把模块建出来、把互相递归的引用
 * （recompose / sendTurn / switchBoard / onNewEvent / setStatus）接到 state 上，
 * 然后交给 boot()。
 *
 * ## 拆分清单（谁负责什么）
 *
 *   app/state.ts        全局共享状态（一个 AppState 对象）
 *   app/elements.ts     DOM 元素清单（全 App 唯一按 id 找元素的地方）
 *   app/statusBar.ts    状态条 + 调试读数（HUD）
 *   app/boardView.ts    板面视图：折叠 → 内容层 + 墨迹层
 *   app/persistence.ts  事件落盘 + 会话/板记录防抖保存
 *   app/channels.ts     模型渠道：注册表 / 下拉框 / 当前选择
 *   app/toolExec.ts     AI 工具调用落到事件日志
 *   app/turn.ts         一次对话回合（sendTurn）
 *   app/composer.ts     输入条 + 选项条 + 待发截图
 *   app/feedbackMenu.ts 长按 AI 写的块 → 给反馈
 *   app/toolbar.ts      笔 / 橡皮 / 颜色 / 粗细 / 撤销 / 清空
 *   app/boardsUi.ts     板列表：切换 / 新建 / 改名 / 删除
 *   app/syncUi.ts       同步：手动 + 自动
 *   app/dataUi.ts       数据与备份面板
 *   app/materialsUi.ts  资料（RAG）面板 + 文本/PDF 导入
 *   app/historyUi.ts    学习记录面板 + 跨板检索 + 定位
 *   app/menuUi.ts       菜单 / 渠道设置 / 首次使用引导
 *   app/topBar.ts       状态条上那两个按钮（菜单 / AI 对话）
 *   app/runtimeEnv.ts   运行环境判定 + 工具状态描述
 *   app/boot.ts         启动序列
 *
 * 各层职责的完整说明见 docs/技术开发文档.md §2：
 *   core/ 事件日志是唯一真相，store/ 持久化，ink/ 手写，
 *   ai/ 模型渠道与回路，ui/ 通用面板组件，app/ 把它们接成应用。
 */

import './style.css';

import type { Context } from '@earendil-works/pi-ai';
import type { BoardState } from './core/board';
import type { Store } from './store/types';
import type { SessionRecord } from './core/session';
import type { ChannelConfig } from './ai/channels';
import type { TranscriptTurn } from './ui/transcriptPanel';

import { ContentLayer } from './ui/contentLayer';

import { createAppState } from './app/state';
import { getElements } from './app/elements';
import { createStatusBar } from './app/statusBar';
import { createBoardView } from './app/boardView';
import { createPersistence } from './app/persistence';
import { createChannels } from './app/channels';
import { createToolExecutors } from './app/toolExec';
import { createAiNotice } from './app/notice';
import { createCaptureService } from './app/capture';
import { createTurn } from './app/turn';
import { createComposer } from './app/composer';
import { createFeedbackMenu } from './app/feedbackMenu';
import { createToolbar } from './app/toolbar';
import { createBoardsUi } from './app/boardsUi';
import { createSyncUi } from './app/syncUi';
import { createMenuUi } from './app/menuUi';
import { boot } from './app/boot';

// ── 组合根 ─────────────────────────────────────────────────────

// 备份里要写的版本号 —— scripts/version.mjs 就靠这行
export const APP_VERSION = '0.1.15';

const el = getElements();
const state = createAppState();

const content = new ContentLayer(el.contentEl);

/** AI 对话记录（模型的回答与思考）——只在内存，不进事件日志 */
const transcript: TranscriptTurn[] = [];

// 状态条要先有 —— 别的模块都要往它上面写话
const status = createStatusBar(state, el);
state.setStatus = status.setStatus;

// composer 需要 view（截图），view 需要 composer（画选项条）——
// 用一个可变的洞打破环：先建 composer（暂不绑事件不行）不行，事件绑定在工厂里……
// 所以换成：view 先建（paintChoices 传一个读 composer 的间接层），composer 后建。
let paintChoicesImpl: () => void = () => {};
const view = createBoardView(state, el, content, status, () => paintChoicesImpl());

const capture = createCaptureService(state, view);
const composer = createComposer(state, el, status, capture);
paintChoicesImpl = composer.paintChoices;
const aiNotice = createAiNotice(el.aiNotice);
const feedback = createFeedbackMenu(state, el, status);
const toolbar = createToolbar(state, el, view);
state.onPageChanged = () => {
  toolbar.disarmClear();
  toolbar.syncUndo();
  composer.setComposing(false);
};
// 每次重画都刷新撤销按钮：没笔迹时置灰，避免按了没反应
state.recompose = () => {
  view.recompose();
  toolbar.syncUndo();
};

const channels = createChannels(state, el, composer.updateSendEnabled);
state.activeModel = channels.activeModel;

// boards 需要 seedConversation（boot 里那个），但它操作 state.conversation，
// 所以这里直接给一个闭包，实现放在 boot.ts 里
const boards = createBoardsUi(state, status, view, toolbar, (theLog) => {
  // 由 boot.ts 的 seedConversation 填充（boot 前调用是编程错误）
  seedConversationFn?.(theLog);
});
let seedConversationFn: ((theLog: import('./core/events').EventLog) => void) | null = null;

const persistence = createPersistence(state, status, null);
state.onNewEvent = persistence.onNewEvent;

const sync = createSyncUi(state, status, view);
const tools = createToolExecutors(state, status, aiNotice, capture);

const turn = createTurn(
  state,
  status,
  transcript,
  { notify: () => transcriptPanelNotify() },
  tools,
  composer.setRunning,
);
state.sendTurn = turn.sendTurn;

const menu = createMenuUi(state, el, channels, status);

// transcriptPanel 在 boot 里建（它不依赖别的），这里只给 turn 一个通知的洞
let transcriptPanelNotify: () => void = () => {};

// ── 启动 ──────────────────────────────────────────────────────

import { seedConversation as seedImpl } from './app/boot';
seedConversationFn = seedImpl.bind(null, state);

boot({
  state,
  el,
  status,
  view,
  composer,
  feedback,
  toolbar,
  channels,
  persistence,
  boards,
  sync,
  menu,
  transcript,
  appVersion: APP_VERSION,
  onTranscriptPanelReady: (notify) => {
    transcriptPanelNotify = notify;
  },
}).catch((err: unknown) => {
  console.error('启动失败：', err);
  status.setStatus(`启动失败：${err instanceof Error ? err.message : String(err)}`);
});

// ── 开发期工具 ────────────────────────────────────────────────

declare global {
  interface Window {
    __whiteboard?: {
      log: () => typeof state.log;
      state: () => BoardState;
      store: () => Store | null;
      session: () => SessionRecord | null;
      channels: () => { user: ChannelConfig[]; active: string };
      conversation: () => Context;
      reset: () => Promise<void>;
    };
  }
}

window.__whiteboard = {
  log: () => state.log,
  state: () => state.board,
  store: () => state.store,
  session: () => state.session,
  channels: () => ({
    user: state.userChannels,
    active: `${state.activeChannelId}::${state.activeModelId}`,
  }),
  conversation: () => state.conversation,
  reset: async () => {
    await state.store?.clear();
    location.reload();
  },
};
