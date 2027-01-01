/**
 * 分页白板的折叠与容量守卫测试
 *
 * 页是模型和用户共同的操作对象：模型可以自己 new_page，也可以原地 set/remove。
 * 这些测试钉住三件事：
 *   ① 旧事件（没有 pageId）永远落在第一页，升级不丢内容
 *   ② 笔迹、清空、撤销都只作用于自己那一页
 *   ③ 一页写满时工具会被拒绝，并明确让模型翻页
 */

import { describe, expect, it } from 'vitest';

import { composeBoard, lastPage, lastStroke, pageOf, startupPage, totalPoints } from './board';
import { EventLog } from './events';
import {
  PAGE_HARD_LIMIT,
  PAGE_MAX_BLOCKS,
  checkPageCapacity,
  estimateBlockWeight,
  estimatePageWeight,
  pageFill,
} from './pages';
import type { Point, Stroke } from '../ink/strokes';

function stroke(id: string, points = 2): Stroke {
  const pts: Point[] = [];
  for (let i = 0; i < points; i += 1) pts.push({ x: i, y: i, pressure: 0.5, t: i });
  return { id, color: '#000', size: 4, erase: false, source: 'pen', points: pts };
}

function makeLog() {
  let t = 1000;
  return new EventLog({
    boardId: 'b1',
    sessionId: 's1',
    deviceId: 'dev-A',
    now: () => (t += 10),
  });
}

describe('显式页', () => {
  it('没有 page.create 时也有一张默认第一页', () => {
    const board = composeBoard('b1', []);
    expect(board.pages).toHaveLength(1);
    expect(board.pages[0]?.title).toBeNull();
    expect(board.pages[0]?.blocks).toEqual([]);
  });

  it('旧版本的事件没有 pageId，全部归到第一页 —— 升级不丢内容', () => {
    const log = makeLog();
    log.aiWrite({ op: 'append', html: '<p>旧版内容</p>', region: '旧块' });
    log.writeStroke(stroke('s1'));

    const board = composeBoard('b1', log.all);
    expect(board.pages).toHaveLength(1);
    expect(board.pages[0]?.blocks.map((b) => b.region)).toEqual(['旧块']);
    expect(board.pages[0]?.strokes.map((s) => s.id)).toEqual(['s1']);
  });

  it('page.create 按顺序增加页，页 id 就是那条事件的 id', () => {
    const log = makeLog();
    const p2 = log.newPage('ai');
    const p3 = log.newPage('user');

    const board = composeBoard('b1', log.all);
    expect(board.pages.map((p) => p.id)).toEqual([board.pages[0]!.id, p2.id, p3.id]);
    expect(lastPage(board).id).toBe(p3.id);
  });

  it('AI 写到指定页，不会跑到第一页', () => {
    const log = makeLog();
    const p2 = log.newPage('ai');
    log.aiWrite({ op: 'append', html: '<p>第二页</p>', region: '讲解', pageId: p2.id });

    const board = composeBoard('b1', log.all);
    expect(board.pages[0]?.blocks).toEqual([]);
    expect(pageOf(board, p2.id).blocks[0]?.html).toBe('<p>第二页</p>');
  });

  it('set / remove 只在指定页内生效，不会误改别的页上的同名区域', () => {
    const log = makeLog();
    const p2 = log.newPage('ai');
    log.aiWrite({ op: 'append', html: '<p>第一页的例题</p>', region: '例题' });
    log.aiWrite({ op: 'append', html: '<p>第二页的例题</p>', region: '例题', pageId: p2.id });
    log.aiWrite({ op: 'set', html: '<p>第二页修正后</p>', region: '例题', pageId: p2.id });
    log.aiWrite({ op: 'remove', region: '例题', pageId: p2.id });

    const board = composeBoard('b1', log.all);
    expect(board.pages[0]?.blocks[0]?.html).toBe('<p>第一页的例题</p>');
    expect(pageOf(board, p2.id).blocks).toHaveLength(0);
  });
});

describe('打开板时停在哪一页', () => {
  it('最后一页有内容就停在它（即使用户中间点过 + 但没写）', () => {
    const log = makeLog();
    log.aiWrite({ op: 'append', html: '<p>有内容</p>', region: 'a' });
    log.newPage('user');
    log.newPage('user');

    const board = composeBoard('b1', log.all);
    expect(startupPage(board).blocks.map((b) => b.region)).toEqual(['a']);
  });

  it('所有页都空时停在最后一页', () => {
    const board = composeBoard('b1', []);
    expect(startupPage(board).id).toBe(board.pages[0]?.id);
  });

  it('只有笔迹的页也算有内容', () => {
    const log = makeLog();
    const p2 = log.newPage('user');
    log.writeStroke(stroke('s1'), p2.id);
    const board = composeBoard('b1', log.all);
    expect(startupPage(board).id).toBe(p2.id);
  });
});

describe('笔迹按页隔离', () => {
  it('两页各自累积笔迹，互不串页', () => {
    const log = makeLog();
    const p2 = log.newPage('user');
    log.writeStroke(stroke('s1'));
    log.writeStroke(stroke('s2'), p2.id);

    const board = composeBoard('b1', log.all);
    expect(board.pages[0]?.strokes.map((s) => s.id)).toEqual(['s1']);
    expect(pageOf(board, p2.id).strokes.map((s) => s.id)).toEqual(['s2']);
  });

  it('清空某一页不会清掉另一页的笔迹', () => {
    const log = makeLog();
    const p2 = log.newPage('user');
    log.writeStroke(stroke('s1'));
    log.writeStroke(stroke('s2'), p2.id);
    log.clearInk(p2.id);

    const board = composeBoard('b1', log.all);
    expect(board.pages[0]?.strokes.map((s) => s.id)).toEqual(['s1']);
    expect(pageOf(board, p2.id).strokes).toHaveLength(0);
  });

  it('撤销只撤本页最后一笔；lastStroke 也按页取', () => {
    const log = makeLog();
    const p2 = log.newPage('user');
    log.writeStroke(stroke('s1'));
    log.writeStroke(stroke('s2'), p2.id);
    expect(lastStroke(composeBoard('b1', log.all), p2.id)?.id).toBe('s2');

    log.undoStroke('s2', p2.id);
    const board = composeBoard('b1', log.all);
    expect(pageOf(board, p2.id).strokes).toHaveLength(0);
    expect(board.pages[0]?.strokes.map((s) => s.id)).toEqual(['s1']);
  });

  it('totalPoints 统计全部页（调试读数用）', () => {
    const log = makeLog();
    const p2 = log.newPage('user');
    log.writeStroke(stroke('s1', 3));
    log.writeStroke(stroke('s2', 4), p2.id);
    expect(totalPoints(composeBoard('b1', log.all))).toBe(7);
  });
});

describe('页容量守卫', () => {
  it('空页可以写一小块', () => {
    expect(
      checkPageCapacity({ blocks: [], strokes: [] }, { op: 'append', html: '<p>一小段</p>' }),
    ).toBeNull();
  });

  it('内容超硬上限时拒绝，并提示用 new_page', () => {
    const huge = `<p>${'很长'.repeat(PAGE_HARD_LIMIT)}</p>`;
    const reason = checkPageCapacity({ blocks: [], strokes: [] }, { op: 'append', html: huge });
    expect(reason).not.toBeNull();
    expect(reason).toContain('new_page');
  });

  it('块数超过上限时也拒绝 —— 一堆小块同样会把一屏塞满', () => {
    const blocks = Array.from({ length: PAGE_MAX_BLOCKS }, (_, i) => ({
      region: `r${i}`,
      html: '<p>x</p>',
      sourceEventId: `e${i}`,
    }));
    const reason = checkPageCapacity(
      { blocks, strokes: [] },
      { op: 'append', html: '<p>再来一块</p>' },
    );
    expect(reason).not.toBeNull();
  });

  it('set 替换已有块时按差值计算 —— 小改不会被误拒', () => {
    const blocks = [
      { region: 'a', html: `<p>${'长'.repeat(PAGE_HARD_LIMIT - 150)}</p>`, sourceEventId: 'e1' },
    ];
    expect(
      checkPageCapacity(
        { blocks, strokes: [] },
        { op: 'set', region: 'a', html: '<p>缩短了</p>' },
      ),
    ).toBeNull();
  });

  it('remove 永远允许 —— 删掉内容不会让页更满', () => {
    const blocks = [{ region: 'a', html: `<p>${'满'.repeat(PAGE_HARD_LIMIT)}</p>`, sourceEventId: 'e1' }];
    expect(checkPageCapacity({ blocks, strokes: [] }, { op: 'remove', region: 'a' })).toBeNull();
  });

  it('SVG 比同字数文字更占地方；pageFill 在 0~1 之间', () => {
    expect(estimateBlockWeight('<svg><circle/></svg>')).toBeGreaterThan(
      estimateBlockWeight('<p>圆</p>'),
    );
    expect(pageFill({ blocks: [], strokes: [] })).toBe(0);
    expect(pageFill({ blocks: [{ region: 'a', html: '<p>x</p>', sourceEventId: 'e' }], strokes: [] }))
      .toBeGreaterThan(0);
    expect(estimatePageWeight({ blocks: [], strokes: [stroke('s1', 80)] })).toBe(10);
  });
});

describe('删除整页（page.delete）', () => {
  it('删掉指定页，其他页不受影响', () => {
    const log = makeLog();
    const p2 = log.newPage('ai');
    log.aiWrite({ op: 'append', html: '<p>一</p>', region: 'a' });
    log.aiWrite({ op: 'append', html: '<p>二</p>', region: 'b', pageId: p2.id });
    log.deletePage(p2.id);

    const board = composeBoard('b1', log.all);
    expect(board.pages.map((p) => p.id)).toEqual(['p:default']);
    expect(board.pages[0]?.blocks[0]?.region).toBe('a');
  });

  it('★ 至少保留一页 —— 删最后一页是空操作（界面不会没有板可看）', () => {
    const log = makeLog();
    log.deletePage('p:default');
    const board = composeBoard('b1', log.all);
    expect(board.pages).toHaveLength(1);
  });

  it('删除可以靠日志恢复（事件只追加，不真删）', () => {
    const log = makeLog();
    const p2 = log.newPage('ai');
    log.aiWrite({ op: 'append', html: '<p>要删的</p>', region: 'a', pageId: p2.id });
    log.deletePage(p2.id);
    expect(composeBoard('b1', log.all).pages).toHaveLength(1);
    // 原始事件还在，删掉 page.delete 重新折叠就能找回（将来做撤销用）
    const withoutDelete = log.all.filter((e) => e.kind !== 'page.delete');
    expect(composeBoard('b1', withoutDelete).pages).toHaveLength(2);
  });
});

describe('用户关掉选项（user.dismiss-choices）', () => {
  it('关掉之后 choices 清空，不假装用户选了某项', () => {
    const log = makeLog();
    log.aiAsk([{ id: 'a', label: '继续' }]);
    expect(composeBoard('b1', log.all).choices).toHaveLength(1);
    log.dismissChoices();
    expect(composeBoard('b1', log.all).choices).toBeNull();
  });
});
