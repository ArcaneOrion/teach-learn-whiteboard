/**
 * 板列表：多块板之间切换
 *
 * 从 main.ts 拆出来。**板 = 主题**（长期），**会话 = 一次坐下学习**（有始有终），
 * 两者正交 —— 所以切板不换会话、对话上下文清零重来。
 */

import type { BoardEvent } from '../core/types';
import { EventLog } from '../core/events';
import type { Store } from '../store/types';
import { makeId } from '../store/types';
import { countContentEvents, pickStartupBoard } from '../store/boards';
import { BoardsPanel, type BoardSummary } from '../ui/boardsPanel';
import type { AppState } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { BoardView } from './boardView';
import type { AppToolbar } from './toolbar';

export interface AppBoards {
  switchBoard: (nextId: string) => Promise<void>;
  makeLogFor: (id: string, events: readonly BoardEvent[]) => EventLog;
  /** 板列表面板（boot 建好后有值） */
  boardsPanel: BoardsPanel | null;
  /** 建板列表面板（boot 里调） */
  makeBoardsPanel: (theStore: Store) => BoardsPanel;
}

export function createBoardsUi(
  state: AppState,
  status: StatusBar,
  view: BoardView,
  toolbar: AppToolbar,
  seedConversation: (theLog: EventLog) => void,
): AppBoards {
  /**
   * 给某块板建一个事件日志。
   *
   * ⚠️ `sessionId` 用的是**当前会话**，不是新建一个 ——
   * 这就是「板 ≠ 会话」的落地：同一次学习里可以翻好几块板。
   */
  function makeLogFor(id: string, events: readonly BoardEvent[]): EventLog {
    const theLog = new EventLog(
      { boardId: id, sessionId: state.session?.id ?? '', deviceId: state.deviceId },
      events,
    );
    theLog.onAppend((e) => {
      void state.onNewEvent(e);
    });
    return theLog;
  }

  /** 切到另一块板。会话不变。 */
  async function switchBoard(nextId: string): Promise<void> {
    const theStore = state.store;
    if (theStore === null || nextId === state.boardId) return;

    const next = await theStore.getBoard(nextId);
    if (next === null) return;

    state.boardId = nextId;
    state.boardRecord = next;
    state.log = makeLogFor(nextId, await theStore.loadEvents(nextId));
    // 打开一块板时落到最后一页（离上次写到的地方最近）；空串让 recompose 兜底
    state.currentPageId = '';
    state.aiPageId = '';

    // 对话上下文是「这块板上的往来」，换板就得重来
    state.conversation.messages = [];
    seedConversation(state.log);

    // 「清空」的"上膛"状态不跨板带着走 —— 在 A 板点了第一次、切到 B 板随手一点，
    // 不该把 B 板清掉
    toolbar.disarmClear();

    state.recompose();
    view.renderer.redrawAll();

    const content = countContentEvents(state.log.all);
    status.setStatus(`切到「${next.title}」${content === 0 ? '（还是空的）' : ` · ${content} 处内容`}`);
  }

  let boardsPanel: BoardsPanel | null = null;

  function makeBoardsPanel(theStore: Store): BoardsPanel {
    const summaries = async (): Promise<BoardSummary[]> => {
      const boards = await theStore.listBoards();
      const out: BoardSummary[] = [];
      for (const board of boards) {
        out.push({
          board,
          contentCount: countContentEvents(await theStore.loadEvents(board.id)),
          isCurrent: board.id === state.boardId,
        });
      }
      return out;
    };

    return new BoardsPanel({
      list: summaries,

      onSwitch: async (id) => {
        await switchBoard(id);
      },

      onCreate: async (title) => {
        const now = Date.now();
        const id = makeId('b');
        await theStore.putBoard({
          id, userId: 'local', title, createdAt: now, updatedAt: now, archived: 0,
        });
        await switchBoard(id);
        // 写一条 board.create，这块板才有名字和出生时间
        state.log?.createBoard(title);
        state.recompose();
      },

      onRename: async (id, title) => {
        if (id === state.boardId && state.log !== null) {
          // 当前这块：走正常的事件通路
          state.log.renameBoard(title);
          if (state.boardRecord !== null) {
            state.boardRecord.title = title;
            await theStore.putBoard(state.boardRecord);
          }
          state.recompose();
          return;
        }

        // 别的板：建一个临时日志把重命名事件追加进去（onAppend 会负责落盘）
        const record = await theStore.getBoard(id);
        if (record === null) return;
        const temp = makeLogFor(id, await theStore.loadEvents(id));
        const event = temp.renameBoard(title);
        await theStore.putBoard({ ...record, title, updatedAt: event.createdAt });
      },

      onDelete: async (id) => {
        await theStore.deleteBoard(id);
        // 删掉的正好是当前这块 → 换一块有内容的，没有就新建
        if (id === state.boardId) {
          const rest = await theStore.listBoards();
          const counts = new Map<string, number>();
          for (const b of rest) counts.set(b.id, countContentEvents(await theStore.loadEvents(b.id)));
          const next = pickStartupBoard(rest, (bid) => counts.get(bid) ?? 0);

          if (next === null) {
            const now = Date.now();
            const freshId = makeId('b');
            await theStore.putBoard({
              id: freshId, userId: 'local', title: '未命名', createdAt: now, updatedAt: now, archived: 0,
            });
            state.boardId = '';
            await switchBoard(freshId);
            state.log?.createBoard('未命名');
            state.recompose();
          } else {
            state.boardId = '';
            await switchBoard(next.id);
          }
        }
      },
    });
  }

  return {
    switchBoard,
    makeLogFor,
    get boardsPanel() {
      return boardsPanel;
    },
    set boardsPanel(panel: BoardsPanel | null) {
      boardsPanel = panel;
    },
    makeBoardsPanel,
  };
}
