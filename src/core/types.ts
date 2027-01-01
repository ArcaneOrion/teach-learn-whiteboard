/**
 * 核心数据类型
 *
 * `core/` 目录的纪律（见技术文档 §2）：
 *   · 不出现任何界面代码（不碰 DOM）
 *   · 不出现任何 SQL
 *   · 只做纯逻辑，输入输出都是普通对象
 *
 * 所以它可以被单元测试直接覆盖，将来换界面、加同步也不会牵连一片。
 */

import type { Stroke } from '../ink/strokes';

/** 谁产生的这个事件 */
export type Actor = 'user' | 'ai' | 'system';

/** 事件类型 —— 这是「唯一真相」的词汇表 */
export type EventKind =
  // 板的生命周期
  | 'board.create'
  | 'board.rename'
  // 显式翻页：模型或用户开一新页
  | 'page.create'
  // 删掉一整页（只从可见页里移除；事件日志还在，以后能恢复）
  | 'page.delete'
  // AI 写板面
  | 'ai.write'
  | 'ai.ask'
  // 用户动作
  | 'user.answer'
  /** 用户不想从模型给的选项里挑，直接把它关掉 */
  | 'user.dismiss-choices'
  | 'user.say'
  // 笔迹
  | 'ink.stroke'
  | 'ink.undo'
  | 'ink.clear'
  // 视觉回流：把板面拍成图发给模型（技术文档 §12）
  | 'board.snapshot'
  // 反馈：用户对 AI 某次输出的表态（技术文档 §11）
  | 'feedback'
  // 🔲 预留：记忆（v1 不产生，但解析器认识它，见技术文档 §10.1）
  | 'memory.set';

/**
 * 用户对 AI 一次输出的表态。
 *
 * 产品文档的取舍：**一个手势就能给**，不要弹窗、不要填表 ——
 * 所以只有三档，没有打分、没有文本框。
 */
export type FeedbackRating = 'useful' | 'useless' | 'wrong';

/** 所有事件共有的「信封」 */
export interface EventEnvelope {
  /** 全局唯一 */
  id: string;
  /** 属于哪块板 */
  boardId: string;
  /** 属于哪次会话（技术文档 §8：板 = 主题，会话 = 一次坐下学习） */
  sessionId: string;
  /** 板内递增序号，决定折叠顺序 */
  seq: number;
  actor: Actor;
  /** UTC 毫秒时间戳 */
  createdAt: number;
  /** 哪台设备产生的（同步时用来定序、去重） */
  deviceId: string;
  /** 0 = 还没同步到远端 */
  synced: 0 | 1;
}

/** AI 出的选项 */
export interface Choice {
  id: string;
  label: string;
}

/**
 * 一页的默认 id。
 *
 * 旧版本的事件里没有 pg，它们都算在「第一页」上 —— 这样升级之后
 * 以前写的内容不会凭空消失，也不会被当成一块新板。
 */
export const DEFAULT_PAGE_ID = 'p:default';

/**
 * AI 允许对板面做的操作（技术文档 §4）。
 *
 * 注意这里**没有**「重发整块 HTML」这个选项 —— 那是刻意的：
 * 整块重发会冲掉用户笔迹、把滚动顶回顶部、还白烧 token。
 *
 * 从分页版开始，每个操作都可以带 `pageId`：
 *   · 不填 = 第一页（旧事件全都按这个语义折叠）
 *   · 填 = 模型或用户明确指定了页
 * 页是**显式的事件**（page.create），不是按高度自动切的。
 */
export type BoardOp =
  | { op: 'append'; html: string; region?: string; pageId?: string }
  | { op: 'set'; region: string; html: string; pageId?: string }
  | { op: 'remove'; region: string; pageId?: string };

/**
 * 事件 = 信封 + 类型 + 载荷。
 *
 * 用「可辨识联合」而不是 `payload: unknown`：折叠时 TypeScript 能按 `kind`
 * 自动收窄类型，字段名写错编译器立刻报错。
 */
export type BoardEvent = EventEnvelope &
  (
    | { kind: 'board.create'; payload: { title: string } }
    /**
     * 改板的名字。
     *
     * 是事件而不是"改一下 BoardRecord 的字段" —— 因为板面状态必须是
     * **事件序列的纯函数**，否则回放日志、同步到别的设备之后名字就对不上了。
     */
    | { kind: 'board.rename'; payload: { title: string } }
    /**
     * 开一页新的。
     *
     * 页 id 就用这条事件的 id —— 事件 id 本来就是全局唯一的，
     * 这样同步到别的设备时不需要再单独生成一份 id。
     */
    | { kind: 'page.create'; payload: { title?: string } }
    /** 删掉某一页。pageId 指向 page.create 那条事件的 id（默认第一页用 DEFAULT_PAGE_ID） */
    | { kind: 'page.delete'; payload: { pageId: string } }
    | { kind: 'ai.write'; payload: BoardOp }
    | { kind: 'ai.ask'; payload: { choices: Choice[] } }
    | { kind: 'user.answer'; payload: { choiceId: string } }
    | { kind: 'user.dismiss-choices'; payload: null }
    | { kind: 'user.say'; payload: { text: string } }
    | { kind: 'ink.stroke'; payload: { stroke: Stroke; pageId?: string } }
    | { kind: 'ink.undo'; payload: { strokeId: string; pageId?: string } }
    | { kind: 'ink.clear'; payload: { pageId?: string } | null }
    /**
     * 把板面拍成图发给模型（视觉回流）。
     *
     * ⚠️ 事件里**只存 attachmentId，不存图片本身** —— 一张图一百多 KB，
     * 而事件日志每次写入都要整体读写，几张图就能让它慢得没法用。
     *
     * `text` 和图片是**同一次发送**的两部分，所以放在同一条事件里，
     * 而不是拆成 board.snapshot + user.say 两条。拆开会让折叠、回放、检索都变复杂。
     */
    | {
        kind: 'board.snapshot';
        payload: {
          attachmentId: string;
          /** 用户在输入条里说的话，可以为空（只画了个圈也能发） */
          text: string | null;
          /** AI 给这张图写的一句话描述，M4 才填 */
          caption: string | null;
          /** 这张图拍的是哪一页；旧事件没有这个字段，按第一页处理 */
          pageId?: string;
        };
      }
    /**
     * 用户对 AI 某次输出的表态。
     *
     * `targetEventId` 指向**被评价的那条 ai.write 事件**，不是板面块的位置 ——
     * 位置会随改写变化，事件 id 不会。
     */
    | {
        kind: 'feedback';
        payload: { targetEventId: string; rating: FeedbackRating };
      }
    | { kind: 'memory.set'; payload: unknown }
  );

/** 取某个事件类型的载荷类型，例如 `EventPayload<'ink.stroke'>` = `{ stroke: Stroke }` */
export type EventPayload<K extends EventKind> = Extract<BoardEvent, { kind: K }>['payload'];

/** 取某个事件类型的完整类型，例如 `EventOf<'ink.stroke'>` */
export type EventOf<K extends EventKind> = Extract<BoardEvent, { kind: K }>;
