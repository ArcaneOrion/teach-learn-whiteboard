/**
 * 启动序列
 *
 * 从 main.ts 拆出来。顺序很讲究，乱一步就是「刷新之后手写不见了」
 * 那类 bug（注释里写着为什么）。boot() 之外还有一个 onBoardReady()：
 * 板就绪之后挂墨迹输入、长按检测、建各面板。
 */

import type { Context } from '@earendil-works/pi-ai';

import { attachInkInput } from '../ink/input';
import { EventLog } from '../core/events';
import { resolveSession } from '../core/session';
import { IndexedDbStore } from '../store/indexedDbStore';
import { MemoryStore } from '../store/memoryStore';
import { makeId } from '../store/types';
import { countContentEvents, pickStartupBoard, reconcileBoards } from '../store/boards';
import { StoreCredentialStore } from '../ai/credentials';
import { TranscriptPanel } from '../ui/transcriptPanel';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { BoardView } from './boardView';
import type { AppComposer } from './composer';
import type { AppFeedback } from './feedbackMenu';
import type { AppToolbar } from './toolbar';
import type { AppChannels } from './channels';
import type { AppPersistence } from './persistence';
import type { AppBoards } from './boardsUi';
import type { AppSync } from './syncUi';
import type { AppMenu } from './menuUi';
import type { SyncConfig } from '../ui/dataPanel';
import type { TranscriptTurn } from '../ui/transcriptPanel';
import { bindTopBarButtons } from './topBar';
import { IS_DEV_BUILD } from './channels';

async function openStore(state: AppState): Promise<void> {
  const idb = new IndexedDbStore();
  try {
    await idb.init();
    state.store = idb;
    state.persistent = true;
    return;
  } catch (err) {
    console.warn('IndexedDB 不可用，这次的数据不会保存：', err);
  }
  const mem = new MemoryStore();
  await mem.init();
  state.store = mem;
  state.persistent = false;
}

/**
 * 从事件日志里恢复一点对话上下文。
 *
 * 板面内容**不进这里** —— 模型写过的板就在板上，不需要再念一遍（那会白烧 token）。
 * 这里只把用户之前问过的话放回去，让模型知道「我们聊到哪了」。
 */
export function seedConversation(state: AppState, theLog: EventLog): void {
  const asks: Context['messages'] = [];
  for (const e of theLog.all) {
    if (e.kind === 'user.say') {
      asks.push({ role: 'user', content: e.payload.text, timestamp: e.createdAt });
    }
  }
  state.conversation.messages = asks.slice(-8);
}

export interface BootDeps {
  state: AppState;
  el: AppElements;
  status: StatusBar;
  view: BoardView;
  composer: AppComposer;
  feedback: AppFeedback;
  toolbar: AppToolbar;
  channels: AppChannels;
  persistence: AppPersistence;
  boards: AppBoards;
  sync: AppSync;
  menu: AppMenu;
  transcript: TranscriptTurn[];
  /** TranscriptPanel 建好后回填通知函数（turn.ts 流式回填要用） */
  onTranscriptPanelReady: (notify: () => void) => void;
  /** 应用版本号（备份导出用）—— main.ts 传进来 */
  appVersion: string;
}

export async function boot(deps: BootDeps): Promise<void> {
  const { state, status, view, channels, persistence, boards } = deps;

  // 把互相递归的引用接到 state 上（boards 的 makeLogFor / switchBoard）
  state.makeLogFor = boards.makeLogFor;
  state.switchBoard = boards.switchBoard;
  // 事件落盘 + 刷新记录索引 —— 没这条线，写进日志的板面内容根本不会被重画
  state.setStatus = status.setStatus;
  state.onNewEvent = persistence.onNewEvent;

  status.setStatus('正在读取…');

  await openStore(state);
  if (state.store === null) throw new Error('存储初始化失败');

  const stored = await state.store.getMeta<string>('deviceId');
  if (stored === null) {
    state.deviceId = makeId('dev');
    await state.store.setMeta('deviceId', state.deviceId);
  } else {
    state.deviceId = stored;
  }

  const decision = resolveSession(Date.now(), await state.store.lastSession(), {
    userId: 'local',
    deviceId: state.deviceId,
    newId: () => makeId('s'),
  });
  if (decision.closed !== null) await state.store.putSession(decision.closed);
  await state.store.putSession(decision.session);
  state.session = decision.session;

  // 先把「有哪些板」跟事件日志对一遍 —— 同步或导入拉回来的板，
  // 本机的 boards 表里可能还没有记录，那样它在界面上永远不出现
  await reconcileBoards(state.store);

  // ★ 选板的规则：优先选**有实质内容**的板（见 store/boards.ts 的说明）。
  //   不然同步把数据拉回来之后，用户看到的会是一块刚建的空板 ——
  //   因为新建的板立刻有一条 board.create，updatedAt 永远是最新的。
  const boardsList = await state.store.listBoards();
  const counts = new Map<string, number>();
  for (const candidate of boardsList) {
    counts.set(candidate.id, countContentEvents(await state.store.loadEvents(candidate.id)));
  }

  let record = pickStartupBoard(boardsList, (id) => counts.get(id) ?? 0);
  if (record === null) {
    const now = Date.now();
    record = { id: makeId('b'), userId: 'local', title: '未命名', createdAt: now, updatedAt: now, archived: 0 };
    await state.store.putBoard(record);
  }
  state.boardRecord = record;
  state.boardId = record.id;

  const existing = await state.store.loadEvents(record.id);
  const theLog = new EventLog(
    { boardId: record.id, sessionId: decision.session.id, deviceId: state.deviceId },
    existing,
  );
  state.log = theLog;
  theLog.onAppend((e) => {
    void persistence.onNewEvent(e);
  });

  state.credentials = new StoreCredentialStore(state.store);
  await channels.refreshRegistry();
  seedConversation(state, theLog);

  state.recompose();

  /**
   * ★★ 启动时必须**手动重画一次墨迹层**。
   *
   * 踩过的坑（「一刷新手写就不见了」）：`renderer` 只在 `resize()` 里重建离屏画布，
   * 而 `resize()` **只在位图尺寸变化时**才重建（那个判断是为了省性能）。
   *
   * 启动顺序恰好卡在这个缝里：
   *   ① canvas 先按版式定尺寸 —— 此时事件还没加载，笔迹是空的
   *   ② 再读回历史事件、`recompose()` —— 它只管内容层（AI 写的 HTML）
   *   ③ 没有任何人再叫墨迹层重画
   *
   * 于是**重载之后板上的手写全是空的**（数据其实好好的，事件都在）——
   * 而且再画一笔只会画出那一笔，看起来像"旧笔迹丢了"。
   *
   * 换板那条路（`switchBoard`）一直是 `recompose(); renderer.redrawAll();` 成对出现的，
   * 所以切板是好的 —— **只有启动这条路漏了**。
   */
  view.renderer.redrawAll();

  await onBoardReady(deps, decision.isNew, existing.length);
}

async function onBoardReady(deps: BootDeps, isNewSession: boolean, loadedCount: number): Promise<void> {
  const { state, el, status, view, composer, feedback, toolbar, boards, sync, menu, transcript } = deps;
  const appVersion = deps.appVersion ?? '0.1.3';

  const theLog = state.log;
  if (theLog === null) return;

  if (loadedCount === 0) theLog.createBoard('未命名');

  state.inkHandle = attachInkInput(
    el.canvas,
    {
      onBegin(stroke) {
        status.reportInput(stroke.source, stroke.points[0]?.pressure ?? 0);
        view.renderer.begin(stroke);
        status.scheduleHud();
      },
      onExtend(stroke) {
        const last = stroke.points[stroke.points.length - 1];
        if (last !== undefined) status.reportInput(stroke.source, last.pressure);
        view.renderer.extend();
        status.scheduleHud();
      },
      onEnd(stroke) {
        /**
         * ⚠️⚠️ 这里**必须现取 `state.log`**，不能用上面那个 `theLog` 常量。
         *
         * 踩过的坑（数据完整性级别）：
         * 这个回调是**长期存活**的 —— 它挂在 canvas 上，一直用到 App 关掉为止。
         * 而 `theLog` 是 `onBoardReady` 开头捕获的**那一刻**的日志。
         * 于是：**切换板之后，所有手写笔迹都还写进上一块板**。
         *
         * 症状极具欺骗性：画的时候一切正常（渲染器在本机把线画出来了），
         * **一刷新就发现笔迹跑到了别的板上**、当前板上什么都没有。
         *
         * 教训：长期存活的回调里，**不要捕获会变的东西**。
         * 重构成 state 对象之后这条纪律依然成立：回调里写 `state.log`，
         * 不在回调外解构。
         */
        state.log?.writeStroke(stroke, state.currentPageId);
        view.renderer.end();
        state.recompose();
      },
      onCancel() {
        view.renderer.cancelActive();
        // 一笔被丢弃通常意味着"用户改成别的手势了"（两指拖动、笔接管手掌）
        // —— 长按计时也该跟着取消，不然会莫名弹出反馈菜单
        feedback.cancelPress();
        status.scheduleHud();
      },
      // 两指拖动 → 在当前这一页里上下看（长公式/图才需要）
      onPan: (dx, dy) => {
        el.scroller.scrollTop -= dy;
        el.scroller.scrollLeft -= dx;
      },
    },
    () => state.inkStyle,
  );

  // 长按检测。放在 attachInkInput 之后 —— 两者互不干扰，但顺序清楚了更好读
  el.canvas.addEventListener('pointerdown', (e) => {
    // 手形工具下墨迹层不接事件，也不该弹反馈菜单
    if (state.tool === 'pan') return;
        feedback.beginPress(e.clientX, e.clientY);
  });

  el.canvas.addEventListener('pointermove', (e) => {
    feedback.trackMove(e.clientX, e.clientY);
  });

  el.canvas.addEventListener('pointerup', () => feedback.cancelPress());
  el.canvas.addEventListener('pointercancel', () => feedback.cancelPress());

  const theStore = state.store;
  const panels = { history: null as null | { open: () => Promise<void> }, data: null as null | { open: () => Promise<void> }, materials: null as null | { open: () => Promise<void> }, boards: null as null | { open: () => Promise<void> } };
  if (theStore !== null) {
    const { makeHistoryPanel } = await import('./historyUi');
    const { makeDataPanel } = await import('./dataUi');
    const { makeMaterialsPanel } = await import('./materialsUi');
    panels.history = makeHistoryPanel(state, view, status);
    panels.data = makeDataPanel(state, status, view, sync, appVersion);
    panels.materials = makeMaterialsPanel(state, status);
    boards.boardsPanel = boards.makeBoardsPanel(theStore);
    panels.boards = boards.boardsPanel;
  }

  const transcriptPanel = new TranscriptPanel(() => transcript);
  bindTopBarButtons(el, transcriptPanel);
  deps.onTranscriptPanelReady(() => transcriptPanel.notify());
  menu.bindEntries(panels);

  // 调试读数：生产构建里默认关掉（它是浮在板面上的，会挡住内容）。
  el.hud.hidden = !IS_DEV_BUILD;
  el.hudToggleBtn.classList.toggle('is-on', !el.hud.hidden);
  el.hudToggleBtn.setAttribute('aria-pressed', String(!el.hud.hidden));

  toolbar.applyTool();
  view.pageNav.sync();
  view.syncSize();
  composer.updateSendEnabled();
  status.paintHud();

  // 退回内存存储是**会丢数据**的状态（刷新就没了），所以放在状态条最前面说
  const warning = state.persistent ? '' : '⚠ 本地存储打不开，这次的数据不会保存 · ';

  /**
   * ⚠️ 状态条是**给用户看的**，别把开发期的代号漏进来。
   *
   * 原来这里写着「M2 · 读回 6 条历史事件 · 续上次会话」——
   * 「M2」是里程碑编号，用户完全不知道那是什么；
   * 「事件」也是实现术语。改成说人话：我在哪块板上、有没有东西。
   */
  const where = state.boardRecord === null ? '' : `「${state.boardRecord.title}」· `;
  const howMuch = loadedCount > 0 ? `${String(loadedCount)} 条记录` : '还是空的';
  const when = isNewSession ? '新的一次学习' : '接着上次';
  status.setStatus(`${warning}${where}${howMuch} · ${when}`);

  // 一个渠道都没有的话，把用户送到渠道设置面前（只提示一次）
  await menu.guideChannelSetup();

  // 配过同步的话，把自动同步开起来（会立刻先同步一次）
  const savedSync = await state.store?.getMeta<SyncConfig>('syncConfig');
  if (savedSync !== null && savedSync !== undefined) sync.applyAutoSync(savedSync);
}
