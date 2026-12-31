/**
 * App 级共享状态 —— 原来散落在 main.ts 顶层的那些 `let`，统一收进一个对象。
 *
 * 为什么收进一个对象（而不是继续当模块级变量）：
 *   · 拆分之后有十几个模块都要读写这些状态，模块级 `let` 会让它们
 *     彼此 import，很快缠成一团不可拆的毛线球；
 *   · 收进一个对象、由 main.ts **在启动时创建并注入**，每个模块只拿引用，
 *     依赖方向就永远是「模块 → state」，不会反过来。
 *
 * 注意：这里只放「会被多处读写的活状态」。各 UI 模块自己的局部状态
 * （比如「清空按钮上膛了吗」）留在各模块内部，不进来。
 */

import type { Api, Context, Model } from '@earendil-works/pi-ai';

import type { InkStyle } from '../ink/input';
import type { BoardRecord, Store } from '../store/types';
import type { SessionRecord } from '../core/session';
import type { ChannelConfig } from '../ai/channels';
import type { StoreCredentialStore } from '../ai/credentials';
import type { EventLog } from '../core/events';
import type { BoardState } from '../core/board';
import type { AppStatus } from './statusBar';
import type { AppChannels } from './channels';
import type { AppBoards } from './boardsUi';
import type { AppTurn } from './turn';
import type { InkInputHandle } from '../ink/input';
import type { AutoSync } from '../sync/autoSync';
import type { AppPersistence } from './persistence';
import { DEFAULT_PAGE_ID } from '../core/types';

/** 「让 AI 看」拍好、等着和文字一起发出去的截图 */
export interface PendingSnapshot {
  attachmentId: string;
  blob: Blob;
  mime: string;
  dataUrl: string;
}

/**
 * 全局可变状态。
 *
 * ⚠️ 模块里凡是要在**回调里读它**的，必须现取 `app.xxx`，不能在回调外
 *   先解构成局部常量 —— 「长期存活的回调里不要捕获会变的东西」
 *   （main.ts 原来那次「切板之后笔迹写进上一块板」的数据完整性 bug，
 *   教训就写在这里，谁动这里谁先读一遍）。
 */
export interface AppState {
  // ── 板与会话 ────────────────────────────────────────────────
  /** 板面状态 —— 永远是「事件序列折叠出来的」 */
  board: BoardState;
  boardId: string;
  /** 用户此刻正在看哪一页（界面上只显示这一页） */
  currentPageId: string;
  /**
   * 模型这一轮写到哪一页。
   *
   * 和 currentPageId 分开：用户中途翻去别的页看笔记时，模型继续写它那一页，
   * 不应当被"你翻到哪它写到哪"带着跑。每轮开始时对齐到用户当前页。
   */
  aiPageId: string;
  log: EventLog | null;
  store: Store | null;
  persistent: boolean;
  session: SessionRecord | null;
  boardRecord: BoardRecord | null;
  saveState: 'ok' | 'pending' | 'failed';

  // ── 设备与同步 ──────────────────────────────────────────────
  /** 这台设备的 id。同步靠它定序，所以必须持久化 */
  deviceId: string;
  /** 自动同步的调度器。没配服务端 / 用户关掉了就是 null */
  autoSync: AutoSync | null;

  // ── 墨迹 ────────────────────────────────────────────────────
  /** 分页后不需要单独的"拖动"工具：一页只有一屏，长内容可两指滑动 */
  /**
   * 画笔 / 橡皮 / 单手拖动。
   *
   * 板面上铺着墨迹层（为了在 AI 写的字上圈画），单指触摸默认会被当成写字；
   * 所以「单手上下滑动看长内容」必须是一个显式工具 —— 像手机上的手写笔 App 一样。
   */
  tool: 'pen' | 'eraser' | 'pan';
  inkStyle: InkStyle;
  /** 手写输入的句柄。长按要弹反馈时，得能把正在画的那一笔撤掉 */
  inkHandle: InkInputHandle | null;

  // ── 模型渠道 ────────────────────────────────────────────────
  credentials: StoreCredentialStore | null;
  registry: AppChannels['registry'];
  userChannels: ChannelConfig[];
  demo: AppChannels['demo'];
  activeChannelId: string;
  activeModelId: string;

  // ── 对话 ────────────────────────────────────────────────────
  /** 对话上下文（模型看到的往来消息）。板面内容不进这里 —— 那是另一条路 */
  conversation: Context;
  running: boolean;
  /** 当前这一轮的取消开关（模型卡住时用户必须能停下来） */
  abortController: AbortController | null;
  pendingSnapshot: PendingSnapshot | null;

  // ── 运行时注入的功能句柄 ─────────────────────────────────────
  /** 模型选择器：当前应该用哪个模型（由 channels.ts 提供） */
  activeModel: () => Model<Api> | null;
  /** 发起一轮对话（由 turn.ts 提供；选项条点选、输入条发送都走它） */
  sendTurn: AppTurn['sendTurn'];
  /** 重新折叠板面并同步给两层（由 boardView.ts 提供） */
  recompose: () => void;
  /** 给某块板建事件日志（由 boardsUi.ts 提供；同步刷新也用它） */
  makeLogFor: AppBoards['makeLogFor'];
  /** 切到另一块板（由 boardsUi.ts 提供） */
  switchBoard: AppBoards['switchBoard'];
  /** 把状态条设成一句话（由 statusBar.ts 提供） */
  setStatus: AppStatus['setStatus'];
  /** 事件落盘 + 刷新记录索引（由 persistence.ts 提供） */
  onNewEvent: AppPersistence['onNewEvent'];
  /** 翻页 / 开新页之后的收尾（由 main.ts 接上：工具栏的"清空本页"上膛状态等） */
  onPageChanged: () => void;
  /** 跳去某一页（由 BoardView / pageNav.ts 提供） */
  showPage: (pageId: string) => void;
}

/** 启动时创建的初始状态。跟原来 main.ts 顶层的初值一字不差。 */
export function createAppState(): AppState {
  const conversation: Context = { messages: [] };
  return {
    board: {
      boardId: '',
      title: '',
      pages: [{ id: DEFAULT_PAGE_ID, title: null, blocks: [], strokes: [] }],
      choices: null,
      snapshots: [],
      feedback: {},
    },
    boardId: '',
    currentPageId: '',
    aiPageId: '',
    log: null,
    store: null,
    persistent: false,
    session: null,
    boardRecord: null,
    saveState: 'ok',

    deviceId: '',
    autoSync: null,

    tool: 'pen',
    inkStyle: { color: '#1f2328', size: 4, erase: false },
    inkHandle: null,

    credentials: null,
    registry: null,
    userChannels: [],
    demo: null,
    activeChannelId: '',
    activeModelId: '',

    conversation,
    running: false,
    abortController: null,
    pendingSnapshot: null,

    // 下面四个由 main.ts（组合根）在启动时接上。
    // 先给一个「没接上就明确报错」的实现，避免静默失败。
    activeModel: () => null,
    sendTurn: () => {
      throw new Error('sendTurn 还没接上');
    },
    recompose: () => {
      throw new Error('recompose 还没接上');
    },
    makeLogFor: () => {
      throw new Error('makeLogFor 还没接上');
    },
    switchBoard: async () => {
      throw new Error('switchBoard 还没接上');
    },
    setStatus: () => {
      // 启动极早期（状态条元素都还没拿到）静默丢弃是可接受的
    },
    onNewEvent: async () => {},
    onPageChanged: () => {},
    showPage: () => {},
  };
}
