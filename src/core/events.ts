/**
 * 事件日志 —— 唯一真相
 *
 * 本项目最重要的一个设计决定（技术文档 §3）：
 *   **唯一真相是一串「只追加、不修改」的事件。板面长什么样，是把它折叠算出来的。**
 *
 * 打个比方：板面是电影画面，事件日志是胶片。画面可以随时重放，胶片永远不动。
 *
 * 为什么这么做：同步几乎白拿（推拉日志即可，事件不可变所以没有冲突）、
 * 撤销免费、学习记录免费、可回放、可搜索。
 */

import type {
  Actor,
  BoardEvent,
  EventEnvelope,
  EventKind,
  EventOf,
  EventPayload,
} from './types';
import type { Stroke } from '../ink/strokes';
import type { BoardOp, Choice, FeedbackRating } from './types';

let counter = 0;

/**
 * 生成事件 id。
 * 同一设备内不重复；将来同步时加上 deviceId 前缀即可全局唯一。
 */
function newEventId(createdAt: number): string {
  counter += 1;
  return `${createdAt.toString(36)}-${counter.toString(36)}`;
}

/**
 * 把「信封 + 类型 + 载荷」拼成一个事件。
 *
 * 这里需要一个类型断言：TypeScript 无法自动证明「任意 kind 与对应 payload 的组合」
 * 就是那个具体的联合成员。断言被关在这一个函数里，外面拿到的都是精确类型。
 */
function make<K extends EventKind>(
  envelope: EventEnvelope,
  kind: K,
  payload: EventPayload<K>,
): EventOf<K> {
  return { ...envelope, kind, payload } as EventOf<K>;
}

export interface EventLogOptions {
  boardId: string;
  sessionId: string;
  deviceId: string;
  /** 便于测试注入固定时间；默认用真实时钟 */
  now?: () => number;
}

/**
 * 一块板的事件日志。
 *
 * 调用方只管「发生了什么」，seq / id / 时间戳 / 设备号由日志统一填 ——
 * 这样就不会出现"某处忘了填 seq"这类错误。
 */
export class EventLog {
  private readonly events: BoardEvent[] = [];
  private seq = 0;
  private readonly listeners = new Set<(event: BoardEvent) => void>();

  private readonly now: () => number;

  /**
   * @param existing 已经持久化过的事件（从存储里读回来的）。
   *                 传进来之后，seq 会接着最大值往下走 —— 这样重启 App 之后
   *                 新事件的序号不会和历史事件撞车。
   */
  constructor(
    private readonly options: EventLogOptions,
    existing: readonly BoardEvent[] = [],
  ) {
    this.now = options.now ?? (() => Date.now());

    for (const e of existing) {
      if (e.boardId !== options.boardId) continue;
      this.events.push(e);
      if (e.seq > this.seq) this.seq = e.seq;
    }
    this.events.sort((a, b) => a.seq - b.seq);
  }

  /** 全部事件（只读） */
  get all(): readonly BoardEvent[] {
    return this.events;
  }

  /**
   * 订阅「有新事件」。
   *
   * 存储层用它来落盘。放在这里而不是让 EventLog 直接依赖存储，是为了让 core/
   * 保持纯净 —— 它不知道自己会被存到哪，也不需要知道。
   *
   * @returns 取消订阅的函数
   */
  onAppend(fn: (event: BoardEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private append<K extends EventKind>(actor: Actor, kind: K, payload: EventPayload<K>): EventOf<K> {
    const createdAt = this.now();
    this.seq += 1;
    const envelope: EventEnvelope = {
      id: newEventId(createdAt),
      boardId: this.options.boardId,
      sessionId: this.options.sessionId,
      seq: this.seq,
      actor,
      createdAt,
      deviceId: this.options.deviceId,
      synced: 0,
    };
    const event = make(envelope, kind, payload);
    this.events.push(event);
    for (const fn of this.listeners) fn(event);
    return event;
  }

  // ── 板的生命周期 ────────────────────────────────────────────

  createBoard(title: string): EventOf<'board.create'> {
    return this.append('user', 'board.create', { title });
  }

  /** 改板的名字。同样是**追加一条事件**，不是去改某个字段 */
  renameBoard(title: string): EventOf<'board.rename'> {
    return this.append('user', 'board.rename', { title });
  }

  /**
   * 开一页新的。页 id 就是这条事件的 id。
   * @param actor 模型自己决定翻页是 'ai'；用户点「+」是 'user'
   */
  newPage(actor: Actor = 'ai', title?: string): EventOf<'page.create'> {
    return this.append(
      actor,
      'page.create',
      title === undefined || title.trim() === '' ? {} : { title: title.trim().slice(0, 24) },
    );
  }

  /**
   * 删掉一整页。
   *
   * 只追加一条事件，不真删日志 —— 这样同步、回放都不会错乱，
   * 以后也能靠折叠规则把页找回来（比如撤销删除）。
   */
  deletePage(pageId: string, actor: Actor = 'ai'): EventOf<'page.delete'> {
    return this.append(actor, 'page.delete', { pageId });
  }

  // ── AI 写板面 ──────────────────────────────────────────────

  aiWrite(op: BoardOp): EventOf<'ai.write'> {
    return this.append('ai', 'ai.write', op);
  }

  aiAsk(choices: Choice[]): EventOf<'ai.ask'> {
    return this.append('ai', 'ai.ask', { choices });
  }

  // ── 用户动作 ────────────────────────────────────────────────

  answer(choiceId: string): EventOf<'user.answer'> {
    return this.append('user', 'user.answer', { choiceId });
  }

  /** 用户关掉模型给的选项（不选，自己另说） */
  dismissChoices(): EventOf<'user.dismiss-choices'> {
    return this.append('user', 'user.dismiss-choices', null);
  }

  say(text: string): EventOf<'user.say'> {
    return this.append('user', 'user.say', { text });
  }

  // ── 笔迹 ────────────────────────────────────────────────────

  writeStroke(stroke: Stroke, pageId?: string): EventOf<'ink.stroke'> {
    return this.append('user', 'ink.stroke', pageId === undefined ? { stroke } : { stroke, pageId });
  }

  /**
   * 撤销一笔。
   *
   * ⚠️ 注意这里**不是**把原事件删掉，而是追加一条「撤销」事件。
   * 这样日志仍然是只追加的，同步和回放都不会错乱。
   * （「把数组里的元素删掉」那种做法在单机时看着更简单，一加同步就会出事。）
   */
  undoStroke(strokeId: string, pageId?: string): EventOf<'ink.undo'> {
    return this.append('user', 'ink.undo', pageId === undefined ? { strokeId } : { strokeId, pageId });
  }

  clearInk(pageId?: string): EventOf<'ink.clear'> {
    return this.append('user', 'ink.clear', pageId === undefined ? null : { pageId });
  }

  // ── 视觉回流 ────────────────────────────────────────────────

  /**
   * 记录「把板面拍成图发给模型」这件事。
   *
   * 图片本体不进事件日志（会把它撑爆），只存 attachmentId。
   */
  snapshot(params: {
    attachmentId: string;
    text: string | null;
    caption?: string | null;
    pageId?: string;
    /** 谁拍的：用户点「让 AI 看」是 user；模型自己调用工具拍是 ai */
    actor?: Actor;
  }): EventOf<'board.snapshot'> {
    return this.append(params.actor ?? 'user', 'board.snapshot', {
      attachmentId: params.attachmentId,
      text: params.text,
      caption: params.caption ?? null,
      ...(params.pageId === undefined ? {} : { pageId: params.pageId }),
    });
  }

  // ── 反馈 ────────────────────────────────────────────────────

  /**
   * 对 AI 某次输出表态。
   *
   * @param targetEventId 被评价的那条 ai.write 事件的 id
   */
  giveFeedback(targetEventId: string, rating: FeedbackRating): EventOf<'feedback'> {
    return this.append('user', 'feedback', { targetEventId, rating });
  }
}
