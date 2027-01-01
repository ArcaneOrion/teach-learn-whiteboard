/**
 * 板面折叠（fold）
 *
 * 输入：一串事件。输出：板面现在长什么样。
 *
 * 这是「事件日志是唯一真相」的落地点 —— 板面没有自己的状态，它永远是
 * **事件序列的函数**。所以只要事件序列一样，折叠出来的板面就一定一样，
 * 不管中间经过了多少次增删改、也不管事件是乱序到达的还是同步来的。
 */

import type { BoardEvent, BoardOp, Choice, EventPayload, FeedbackRating } from './types';
import { DEFAULT_PAGE_ID } from './types';
import type { Stroke } from '../ink/strokes';

/** AI 写在板面上的一块内容 */
export interface BoardBlock {
  /**
   * 区域名。`null` = 未命名块，只能追加、不能被定点替换。
   * 对应 HTML 里的 `data-stage-region="区域名"`。
   */
  region: string | null;
  html: string;
  /**
   * 写出这一块的**事件 id**。
   *
   * 为什么块要记住它是哪条事件写出来的：反馈要指向**事件**而不是位置 ——
   * 位置会随改写变化，事件 id 不会。
   */
  sourceEventId: string;
  /** 这一块属于哪一页。旧数据没有，按第一页处理；新折叠结果总是带着它 */
  pageId?: string;
}

/** 一页白板：一屏教学、一小撮可修改的内容、一组笔迹 */
export interface BoardPage {
  id: string;
  title: string | null;
  blocks: BoardBlock[];
  strokes: Stroke[];
}

/** 折叠出来的板面状态（多页，但一次只看一页） */
export interface BoardState {
  boardId: string;
  title: string;
  /** 至少有一页（默认第一页）；按开页顺序排列 */
  pages: BoardPage[];
  /** AI 出的选项；用户答完就清空 */
  choices: Choice[] | null;
  /** 拍过的截图（只有引用，图片本体在附件表里） */
  snapshots: EventPayload<'board.snapshot'>[];
  /**
   * 反馈：被评价的 ai.write 事件 id → 表态。
   *
   * 同一个目标再次表态会**覆盖**（用户改主意了）。这也让整块板的状态
   * 仍然是事件序列的纯函数 —— 重放日志得到的结果永远一样。
   */
  feedback: Record<string, FeedbackRating>;
}

/**
 * 事件的排序规则。
 *
 * 先按板内序号 `seq`。**序号相同时按 (时间, 设备号) 定序** ——
 * 这个兜底是给同步准备的：两台设备离线时各自递增 seq，一定会撞号，
 * 必须有一个所有设备都能算出一致结果的规则（技术文档 §13）。
 */
export function compareEvents(a: BoardEvent, b: BoardEvent): number {
  if (a.seq !== b.seq) return a.seq - b.seq;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  if (a.deviceId === b.deviceId) return 0;
  return a.deviceId < b.deviceId ? -1 : 1;
}

/** 把事件序列折叠成板面 */
export function composeBoard(boardId: string, events: readonly BoardEvent[]): BoardState {
  const state: BoardState = {
    boardId,
    title: '',
    pages: [{ id: DEFAULT_PAGE_ID, title: null, blocks: [], strokes: [] }],
    choices: null,
    snapshots: [],
    feedback: {},
  };

  const ordered = events
    .filter((e) => e.boardId === boardId)
    .slice()
    .sort(compareEvents);

  for (const e of ordered) applyEvent(state, e);

  return state;
}

function applyEvent(state: BoardState, e: BoardEvent): void {
  switch (e.kind) {
    case 'board.create':
      state.title = e.payload.title;
      return;

    case 'board.rename':
      // 后改的赢 —— 日志里两条都留着（可追溯），折叠结果只有一个
      state.title = e.payload.title;
      return;

    case 'page.create':
      // 页 id 用事件 id：事件本身已经全局唯一，同步时不用再额外造 id
      if (!state.pages.some((p) => p.id === e.id)) {
        state.pages.push({
          id: e.id,
          title: e.payload.title ?? null,
          blocks: [],
          strokes: [],
        });
      }
      return;

    case 'page.delete':
      // 至少留一页：全删光会让界面没有可显示的东西，也没有地方再写
      if (state.pages.length > 1) {
        state.pages = state.pages.filter((p) => p.id !== e.payload.pageId);
      }
      return;

    case 'ai.write':
      applyWrite(state, e.payload, e.id);
      return;

    case 'ai.ask':
      state.choices = e.payload.choices;
      return;

    case 'user.answer':
      state.choices = null;
      return;

    case 'user.dismiss-choices':
      state.choices = null;
      return;

    case 'ink.stroke':
      pageOf(state, e.payload.pageId).strokes.push(e.payload.stroke);
      return;

    case 'ink.undo':
      {
        const page = pageOf(state, e.payload.pageId);
        page.strokes = page.strokes.filter((s) => s.id !== e.payload.strokeId);
      }
      return;

    case 'ink.clear': {
      // 旧事件没有 pageId，按第一页清空；新事件只清自己那一页
      const page = pageOf(state, e.payload?.pageId);
      page.strokes = [];
      return;
    }

    case 'board.snapshot':
      // 拍照不改变板面本身，只记录"拍过这么一张"。将来做时间轴回放时会用到
      state.snapshots.push(e.payload);
      return;

    case 'feedback':
      // 同一个目标再次表态就覆盖 —— 用户改主意是正常的
      state.feedback[e.payload.targetEventId] = e.payload.rating;
      return;

    case 'user.say':
      // 说话不改变板面。将来它会影响喂给模型的上文，但不影响画面
      return;

    case 'memory.set':
      // 🔲 预留：v1 不处理（技术文档 §10.1 的钩子①）
      return;

    default: {
      // ⚠️ 这一行不是多余的：将来往 EventKind 里加了新类型却忘了在这里处理，
      // TypeScript 会在编译期报错，而不是运行时静默出错。
      const unhandled: never = e;
      throw new Error(`折叠时遇到未处理的事件类型：${JSON.stringify(unhandled)}`);
    }
  }
}

/** 应用一次 AI 写板操作 */
function applyWrite(state: BoardState, op: BoardOp, sourceEventId: string): void {
  const page = pageOf(state, 'pageId' in op ? op.pageId : undefined);
  switch (op.op) {
    case 'append':
      page.blocks.push({ region: op.region ?? null, html: op.html, sourceEventId, pageId: page.id });
      return;

    case 'set': {
      const index = page.blocks.findIndex((b) => b.region === op.region);
      if (index === -1) {
        // 要替换的区域不存在 → 退化成追加。
        // 这样 AI 记错区域名时不会丢内容，只是位置不理想
        page.blocks.push({ region: op.region, html: op.html, sourceEventId, pageId: page.id });
      } else {
        // ⚠️ 注意 sourceEventId 要换成**新的**那条事件：
        //    块现在的内容是这次 set 写的，反馈该指向这次
        page.blocks[index] = { region: op.region, html: op.html, sourceEventId, pageId: page.id };
      }
      return;
    }

    case 'remove':
      page.blocks = page.blocks.filter((b) => b.region !== op.region);
      return;

    default: {
      const unhandled: never = op;
      throw new Error(`未知的写板操作：${JSON.stringify(unhandled)}`);
    }
  }
}

// ── 给界面用的小工具 ──────────────────────────────────────────

/**
 * 找到指定页；不存在就回到第一页。
 *
 * 这样旧事件（没有 pageId）和同步时可能先到的「写到某页」事件
 * 都不会把页弄丢 —— 宁可在第一页显示，也不要凭空造一个只有一块的半页。
 */
export function pageOf(state: BoardState, pageId?: string): BoardPage {
  if (pageId !== undefined) {
    const found = state.pages.find((p) => p.id === pageId);
    if (found !== undefined) return found;
  }
  return state.pages[0]!;
}

/** 最后开的那一页（空板或全空页时兜底） */
export function lastPage(state: BoardState): BoardPage {
  return state.pages[state.pages.length - 1] ?? state.pages[0]!;
}

/**
 * 打开一块板时该先看哪一页。
 *
 * 优先「最后一页有内容的」而不是「最后开的一页」：用户点了一次 + 却没写，
 * 刷新后不应该落在一片空白里、让人以为内容丢了。
 */
export function startupPage(state: BoardState): BoardPage {
  for (let i = state.pages.length - 1; i >= 0; i -= 1) {
    const page = state.pages[i];
    if (page !== undefined && (page.blocks.length > 0 || page.strokes.length > 0)) return page;
  }
  return lastPage(state);
}

/** 当前还能撤销的那一笔（也就是最后画上去的那一笔） */
export function lastStroke(state: BoardState, pageId?: string): Stroke | null {
  const strokes = pageOf(state, pageId).strokes;
  return strokes.length > 0 ? (strokes[strokes.length - 1] ?? null) : null;
}

/** 笔迹总采样点数（调试读数用） */
export function totalPoints(state: BoardState): number {
  let n = 0;
  for (const page of state.pages) {
    for (const s of page.strokes) n += s.points.length;
  }
  return n;
}
