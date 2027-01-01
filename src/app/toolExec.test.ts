/** @vitest-environment jsdom */

/**
 * 模型写板工具的执行测试（分页版）
 *
 * 钉住用户拍板的交互：
 *   · 模型可以自己决定「在当前页原地 set / remove」——不用另开一页
 *   · 也可以自己决定 new_page ——像老师翻黑板
 *   · 一页装不下时工具被拒绝，并明确提示它翻页，而不是静默丢内容
 *   · 原地改写/删除会有一条轻提示（不是确认框、不打断）
 */

import { describe, expect, it, vi } from 'vitest';

import { EventLog } from '../core/events';
import { composeBoard, pageOf } from '../core/board';
import { PAGE_MAX_BLOCKS } from '../core/pages';
import { createToolExecutors } from './toolExec';
import type { AppState } from './state';
import type { StatusBarFull } from './statusBar';
import type { AiNotice } from './notice';
import type { CaptureService } from './capture';

function makeHarness(capture?: CaptureService) {
  const log = new EventLog({ boardId: 'b1', sessionId: 's1', deviceId: 'dev' });
  const notice = { show: vi.fn(), hide: vi.fn() } satisfies AiNotice;
  const state = {
    log,
    boardId: 'b1',
    currentPageId: 'p:default',
    aiPageId: 'p:default',
    board: composeBoard('b1', []),
    store: null,
    activeModel: () => ({ id: 'm', input: ['text', 'image'] }),
  } as unknown as AppState;

  state.recompose = vi.fn(() => {
    state.board = composeBoard('b1', log.all);
  });
  state.showPage = vi.fn((pageId: string) => {
    state.currentPageId = pageId;
    state.recompose();
  });

  const status = { setStatus: vi.fn() } as unknown as StatusBarFull;
  const tools = createToolExecutors(state, status, notice, capture);

  // 每写一次事件都要像 main 里那样重新折叠；测试里用 helper 包一层
  const run = async (args: Record<string, unknown>) => {
    const outcome = await tools.executeTool('board_write', args);
    state.recompose();
    return outcome;
  };

  return { state, log, notice, tools, run };
}

describe('模型自行截图 capture_page', () => {
  it('★ 拍下当前页并把图片作为工具结果图片块回给模型', async () => {
    const shot = {
      attachmentId: 'att-9',
      blob: new Blob(['png'], { type: 'image/png' }),
      mime: 'image/png',
      width: 800,
      height: 400,
    };
    const capture = { captureCurrentPage: vi.fn(async () => shot) } as unknown as CaptureService;
    const { tools, state, log } = makeHarness(capture);
    const outcome = await tools.executeTool('capture_page', {});

    expect(outcome.isError).toBeUndefined();
    expect(outcome.images).toHaveLength(1);
    expect(outcome.images?.[0]?.mimeType).toBe('image/png');
    expect(outcome.images?.[0]?.data.length).toBeGreaterThan(0);
    // 记一条 ai 拍的 snapshot 事件（用户之后能在记录里搜到）
    const snap = log.all.find((e) => e.kind === 'board.snapshot');
    expect(snap?.actor).toBe('ai');
    expect(snap?.payload.attachmentId).toBe('att-9');
    expect(state.board.snapshots).toHaveLength(1);
  });

  it('模型没有图片输入能力时，不把图片硬塞进结果，而是明确说明原因', async () => {
    const shot = {
      attachmentId: 'att-9',
      blob: new Blob(['png'], { type: 'image/png' }),
      mime: 'image/png',
      width: 800,
      height: 400,
    };
    const capture = { captureCurrentPage: vi.fn(async () => shot) } as unknown as CaptureService;
    const { tools, state } = makeHarness(capture);
    state.activeModel = () => ({ id: 'm', input: ['text'] }) as never;
    const outcome = await tools.executeTool('capture_page', {});

    expect(outcome.isError).toBe(true);
    expect(outcome.result).toContain('图片输入');
    expect(outcome.images).toBeUndefined();
  });

  it('截图失败时返回错误，不中断整轮', async () => {
    const capture = {
      captureCurrentPage: vi.fn(async () => {
        throw new Error('拍板面失败');
      }),
    } as unknown as CaptureService;
    const { tools } = makeHarness(capture);
    const outcome = await tools.executeTool('capture_page', {});
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toContain('拍板面失败');
  });
});

describe('board_write 的分页行为', () => {
  it('append 写到当前页，并返回页号和区域列表', async () => {
    const { run, state } = makeHarness();
    const outcome = await run({ op: 'append', region: '例题', html: '<p>判别式</p>' });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.result).toContain('第 1 页');
    expect(outcome.result).toContain('例题');
    expect(pageOf(state.board).blocks[0]?.html).toBe('<p>判别式</p>');
  });

  it('set 原地改写当前页的一块，不新开页', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: '例题', html: '<p>旧写法</p>' });
    await run({ op: 'set', region: '例题', html: '<p>新写法</p>' });

    expect(state.board.pages).toHaveLength(1);
    expect(pageOf(state.board).blocks[0]?.html).toBe('<p>新写法</p>');
  });

  it('remove 删掉当前页的一块，并给出提示', async () => {
    const { run, state, notice } = makeHarness();
    await run({ op: 'append', region: '草稿', html: '<p>临时</p>' });
    const outcome = await run({ op: 'remove', region: '草稿' });

    expect(outcome.isError).toBeUndefined();
    expect(pageOf(state.board).blocks).toHaveLength(0);
    expect(notice.show).toHaveBeenCalledWith('AI 删掉了本页的「草稿」');
  });

  it('原地改写会弹轻提示，但不会打断（没有确认框、不是错误）', async () => {
    const { run, notice } = makeHarness();
    await run({ op: 'append', region: '例题', html: '<p>旧</p>' });
    const outcome = await run({ op: 'set', region: '例题', html: '<p>新</p>' });

    expect(outcome.isError).toBeUndefined();
    expect(notice.show).toHaveBeenCalledWith('AI 改写了本页的「例题」');
  });

  it('new_page 新开一页；之后写的内容落到新页', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: '一', html: '<p>第一页</p>' });
    const outcome = await run({ op: 'new_page' });
    await run({ op: 'append', region: '二', html: '<p>第二页</p>' });

    expect(outcome.isError).toBeUndefined();
    expect(state.board.pages).toHaveLength(2);
    expect(state.board.pages[0]?.blocks.map((b) => b.region)).toEqual(['一']);
    expect(state.board.pages[1]?.blocks.map((b) => b.region)).toEqual(['二']);
    expect(state.aiPageId).toBe(state.board.pages[1]?.id);
  });

  it('切页后原地写只改该页，不会动第一页的同名区域', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: '例题', html: '<p>第一页</p>' });
    await run({ op: 'new_page' });
    await run({ op: 'append', region: '例题', html: '<p>第二页</p>' });
    await run({ op: 'set', region: '例题', html: '<p>第二页修正</p>' });

    expect(state.board.pages[0]?.blocks[0]?.html).toBe('<p>第一页</p>');
    expect(state.board.pages[1]?.blocks[0]?.html).toBe('<p>第二页修正</p>');
  });

  it('当前页写满时拒绝 append，并让模型 new_page —— 不静默丢内容', async () => {
    const { run, state } = makeHarness();
    for (let i = 0; i < PAGE_MAX_BLOCKS; i += 1) {
      await run({ op: 'append', region: `r${i}`, html: '<p>一块</p>' });
    }
    const before = pageOf(state.board).blocks.length;
    const outcome = await run({ op: 'append', region: '再一块', html: '<p>放不下</p>' });

    expect(outcome.isError).toBe(true);
    expect(outcome.result).toContain('new_page');
    expect(pageOf(state.board).blocks).toHaveLength(before);
  });

  it('写满当前页之后 new_page 再写能成功', async () => {
    const { run, state } = makeHarness();
    for (let i = 0; i < PAGE_MAX_BLOCKS; i += 1) {
      await run({ op: 'append', region: `r${i}`, html: '<p>一块</p>' });
    }
    await run({ op: 'new_page' });
    const outcome = await run({ op: 'append', region: '新页', html: '<p>继续</p>' });

    expect(outcome.isError).toBeUndefined();
    expect(state.board.pages).toHaveLength(2);
    expect(state.board.pages[1]?.blocks[0]?.region).toBe('新页');
  });

  it('中途用户翻去别页，模型继续写它那一页，不抢用户的视野', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: '第一页', html: '<p>已有内容</p>' });
    await run({ op: 'new_page' });
    const aiPage = state.aiPageId;
    // 用户自己翻回第 1 页看笔记
    state.currentPageId = state.board.pages[0]?.id ?? '';
    await run({ op: 'append', region: '接着讲', html: '<p>模型那一页</p>' });

    expect(state.currentPageId).toBe(state.board.pages[0]?.id);
    expect(pageOf(state.board, aiPage).blocks[0]?.html).toBe('<p>模型那一页</p>');
    expect(state.board.pages[0]?.blocks[0]?.html).toBe('<p>已有内容</p>');
  });

  it('★ 当前页还是空的时候就 new_page 会被拒绝 —— 真实模型实测连续开空页', async () => {
    const { run, state } = makeHarness();
    const outcome = await run({ op: 'new_page' });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.result).toContain('还是空的');
    expect(state.board.pages).toHaveLength(1);
  });

  it('不认识的 op 会给出明确错误（含 new_page 可选值）', async () => {
    const { run } = makeHarness();
    const outcome = await run({ op: 'rewrite_whole_page', html: '<p>整页</p>' });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toContain('new_page');
  });
});

describe('跨页修改（page 参数）', () => {
  it('★ 指定 page 可以改用户点名的别的页，不改模型当前轮的那一页', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: '第一页表格', html: '<p>旧表格</p>' });
    await run({ op: 'new_page' });
    await run({ op: 'append', region: '第二页', html: '<p>第二页内容</p>' });
    const aiPage = state.aiPageId;

    const outcome = await run({ op: 'set', page: 1, region: '第一页表格', html: '<p>改短的三行</p>' });

    expect(outcome.isError).toBeUndefined();
    expect(state.board.pages[0]?.blocks[0]?.html).toBe('<p>改短的三行</p>');
    expect(pageOf(state.board, aiPage).blocks[0]?.html).toBe('<p>第二页内容</p>');
    // 不把用户正看的页面拽走
    expect(state.currentPageId).toBe(state.board.pages[1]?.id);
  });

  it('page 超出范围时明确报错，不写错地方', async () => {
    const { run, state } = makeHarness();
    const outcome = await run({ op: 'set', page: 9, region: 'x', html: '<p>y</p>' });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toContain('一共 1 页');
    expect(state.board.pages[0]?.blocks).toHaveLength(0);
  });

  it('不传 page 时仍然是这一轮写的那一页（旧行为不变）', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'a', html: '<p>A</p>' });
    await run({ op: 'new_page' });
    await run({ op: 'append', region: 'b', html: '<p>B</p>' });
    await run({ op: 'set', region: 'b', html: '<p>B2</p>' });

    expect(state.board.pages[0]?.blocks[0]?.html).toBe('<p>A</p>');
    expect(state.board.pages[1]?.blocks[0]?.html).toBe('<p>B2</p>');
  });
});

describe('删除整页（delete_page）', () => {
  it('★ 指定 page 可以删掉一整页', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'p1', html: '<p>第一页</p>' });
    await run({ op: 'new_page' });
    await run({ op: 'append', region: 'p2', html: '<p>第二页</p>' });
    expect(state.board.pages).toHaveLength(2);

    const outcome = await run({ op: 'delete_page', page: 1 });

    expect(outcome.isError).toBeUndefined();
    expect(state.board.pages).toHaveLength(1);
    expect(state.board.pages[0]?.blocks[0]?.region).toBe('p2');
  });

  it('删掉的是用户正看着的那一页 → 界面自动翻到剩下的页', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'p1', html: '<p>第一页</p>' });
    await run({ op: 'new_page' });
    await run({ op: 'append', region: 'p2', html: '<p>第二页</p>' });
    state.currentPageId = state.board.pages[0]!.id;

    await run({ op: 'delete_page', page: 1 });

    expect(state.currentPageId).toBe(state.board.pages[0]?.id);
  });

  it('删的正好是 AI 正在写的那一页 → aiPageId 落到剩下的页，之后还能继续写', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'p1', html: '<p>第一页</p>' });
    await run({ op: 'new_page' });
    const aiPage = state.aiPageId;
    await run({ op: 'delete_page', page: 2 });

    expect(state.aiPageId).not.toBe(aiPage);
    const outcome = await run({ op: 'append', region: '后续', html: '<p>还能写</p>' });
    expect(outcome.isError).toBeUndefined();
    expect(state.board.pages[0]?.blocks.some((b) => b.region === '后续')).toBe(true);
  });

  it('只剩一页时拒绝删除', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'p1', html: '<p>唯一</p>' });
    const outcome = await run({ op: 'delete_page', page: 1 });
    expect(outcome.isError).toBe(true);
    expect(state.board.pages).toHaveLength(1);
  });

  it('不带 page 参数会报错（不猜着删）', async () => {
    const { run, state } = makeHarness();
    await run({ op: 'append', region: 'p1', html: '<p>第一页</p>' });
    await run({ op: 'new_page' });
    const outcome = await run({ op: 'delete_page' });
    expect(outcome.isError).toBe(true);
    expect(state.board.pages).toHaveLength(2);
  });
});
