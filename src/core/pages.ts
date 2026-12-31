/**
 * 页的容量与寻址（纯逻辑）
 *
 * 白板不再无限向下延伸：一页 = 老师转身在黑板这一屏上写完的一小段。
 * 页面大小无法在模型调用工具的瞬间用 DOM 量出来（核心层不碰界面），
 * 所以这里用一段**稳定、可测试**的估重来判断「这一页还能不能再写」。
 *
 * 估重不是像素，只是相对单位：正文按字符算，公式、图、表格按视觉块补权。
 * 真正排版可能有一两行偏差，但容量守卫只需要在快满时提醒模型翻页，
 * 不需要精确到像素。
 */

import type { BoardPage } from './board';

/**
 * 一页的软上限（超过它就在工具结果里提醒）
 *
 * 真实模型一块公式+文字的讲解大约 250~400 页单位。360 那版实测会把
 * 教师正常的一段讲解切成只剩一块，模型于是连续 new_page——
 * 所以硬上限放到能容纳「一小段讲解」的量；一页仍然有界，不会无限延伸。
 */
export const PAGE_SOFT_LIMIT = 500;
/** 一页的硬上限（超过它 append / set 会被拒绝，让模型自己翻页） */
export const PAGE_HARD_LIMIT = 900;
/** 一页最多放几块（短块堆太多也会把屏幕塞满） */
export const PAGE_MAX_BLOCKS = 4;

/** 把 HTML 变成看得到的文字（只用于估重，不追求和 DOMParser 完全一致） */
function visibleText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 一块 HTML 大约占多少「页单位」 */
export function estimateBlockWeight(html: string): number {
  const text = visibleText(html);
  let weight = text.length;

  // 图、公式、表格这些视觉元素无法只按字符数衡量
  weight += (html.match(/<svg\b/gi) ?? []).length * 320;
  weight += (html.match(/<math\b/gi) ?? []).length * 80;
  weight += (html.match(/<table\b/gi) ?? []).length * 140;
  weight += (html.match(/<tr\b/gi) ?? []).length * 28;
  weight += (html.match(/<pre\b/gi) ?? []).length * 70;
  weight += (html.match(/<img\b/gi) ?? []).length * 220;
  // 块本身有边框、内边距、上下间距
  weight += 28;
  return Math.max(1, weight);
}

/** 一块区域替换后，这一页大约有多满 */
export function estimatePageWeight(page: Pick<BoardPage, 'blocks' | 'strokes'>): number {
  let weight = 0;
  for (const block of page.blocks) weight += estimateBlockWeight(block.html);
  // 笔迹不是主要内容，但整页写满也会挤；每 8 个采样点按 1 个页单位算
  let points = 0;
  for (const stroke of page.strokes) points += stroke.points.length;
  weight += Math.ceil(points / 8);
  return weight;
}

/**
 * 判断一次写入会不会把这一页撑破。
 *
 * @returns `null` = 可以写；否则是给模型看的说明（不是用户报错）
 */
export function checkPageCapacity(
  page: Pick<BoardPage, 'blocks' | 'strokes'>,
  next: { op: 'append' | 'set' | 'remove'; html?: string; region?: string },
): string | null {
  const current = estimatePageWeight(page);
  if (next.op === 'remove') return null;

  const html = next.html ?? '';
  let after = current + estimateBlockWeight(html);
  let afterBlocks = page.blocks.length + 1;
  if (next.op === 'set' && next.region !== undefined) {
    const old = page.blocks.find((b) => b.region === next.region);
    if (old !== undefined) {
      after = current - estimateBlockWeight(old.html) + estimateBlockWeight(html);
      afterBlocks = page.blocks.length;
    }
  }

  if (after <= PAGE_HARD_LIMIT && afterBlocks <= PAGE_MAX_BLOCKS) return null;
  // 改写如果让这一页更轻，即使它原本就超了也放行 —— 重症得先能减负
  if (next.op === 'set' && after < current && afterBlocks <= PAGE_MAX_BLOCKS) return null;

  return [
    `这一页已经放不下了（会到 ${String(after)}，上限 ${String(PAGE_HARD_LIMIT)}）。`,
    '一页能写下的内容有限，手机横屏一屏看不完。',
    '**不要再在这一页重试同一块** —— 直接把这一块拆短，或者调用一次 op:"new_page" 新开一页再写。',
    '如果确实要留在这个页，先用 op:"set"/op:"remove" 精简这一页。',
  ].join('');
}

/** 给模型/状态条看的一页有多满（0~1+） */
export function pageFill(page: Pick<BoardPage, 'blocks' | 'strokes'>): number {
  return estimatePageWeight(page) / PAGE_HARD_LIMIT;
}
