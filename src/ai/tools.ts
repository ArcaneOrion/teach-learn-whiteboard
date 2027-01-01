/**
 * 画布操作 = AI 的工具（技术文档 §4.3）
 *
 * 这是整个项目最重要的一个接口设计：**AI 的输出不是聊天文字，是一组画布操作。**
 *
 * 为什么这么做：
 *   · 操作是**有限的、可审计的、可撤销的**，自由文本不是
 *   · AI 不需要「会写 HTML 之外的东西」——它只需要「会调用工具」
 *   · 渲染、安全、增量更新全部由我们控制
 *
 * ⚠️ 注意这里**没有**「重发整块 HTML」这个工具。那是刻意的：
 *    整块重发会冲掉用户笔迹、把滚动顶回顶部、还白烧 token。
 */

import { Type, type Tool } from '@earendil-works/pi-ai';

export const TOOL_BOARD_WRITE = 'board_write';
export const TOOL_ASK_USER = 'ask_user';
export const TOOL_SEARCH_MATERIALS = 'search_materials';
export const TOOL_CAPTURE_PAGE = 'capture_page';

export const WRITE_OPS = ['append', 'set', 'remove', 'new_page', 'delete_page'] as const;

export const boardTools: Tool[] = [
  {
    name: TOOL_BOARD_WRITE,
    description: [
      '在**当前这一页**白板上写入、修改或翻页。',
      '如果用户要改**别的页**（例如「把第 1 页的表格改短」），传 page=页码（从 1 开始），就能直接改那一页，不用翻回去。',
      '教学像老师转身黑板：每次只写一小块，写完停下让用户看。',
      '默认用 append 在当前页末尾追加一小块；',
      '要修改已经写过的某一块，用 set 并指定它的 region（只改这一块，别重写整页）；',
      '要删掉某一块，用 remove 并指定 region；',
      '内容写到这一页装不下、或者要讲下一段时，用 op:"new_page" 新开一页，再写进去。',
      'op:"new_page" 只需要 op 字段，不用 html/region；它开完页会成为新的一页。',
      '用户说「删掉这一页 / 删掉第 N 页」时，用 op:"delete_page" 并传 page=页码（从 1 开始）—— 整页会被删掉。',
      '只能删掉「有内容的」或「用户明确点名要删」的页；板上至少会留一页，最后删不掉。',
      '整页已经放不下时，不要硬塞，也不要一次重写整页。',
      'html 必须是自包含的 HTML 片段：公式用 MathML，图形用内联 SVG，',
      '样式只用内联 style 属性（<style> 标签会被安全过滤器删掉）。',
      '不要引用任何外部资源（外链图片、字体、脚本），它们会被安全过滤器删掉。',
    ].join(''),
    parameters: Type.Object({
      op: Type.Union(
        [
          Type.Literal('append'),
          Type.Literal('set'),
          Type.Literal('remove'),
          Type.Literal('new_page'),
          Type.Literal('delete_page'),
        ],
        { description: '要做的操作' },
      ),
      region: Type.Optional(
        Type.String({
          description:
            '区域名（只在本页内唯一即可）。op=set / op=remove 时必填；op=append 时建议也给一个，' +
            '这样以后要修改这一段就能用 set 精确替换它，而不用整块重写。',
        }),
      ),
      html: Type.Optional(
        Type.String({ description: 'HTML 片段。op=remove / op=new_page 时省略。' }),
      ),
      page: Type.Optional(
        Type.Number({
          description:
            '要操作第几页（从 1 开始）。省略 = 这一轮正在写的那一页。' +
            '用户点名要改某一页时填它 —— 不必先翻页。op=delete_page 时必填。',
        }),
      ),
    }),
  },
  {
    name: TOOL_ASK_USER,
    description:
      '给用户出几个选项，让他**点一下**就行，不用打字。' +
      '适合「要不要继续」「用哪种解法」这类分支。' +
      '⚠️ **先把问题本身用 board_write 写到板上**，再用这个工具出选项 —— ' +
      '选项条上只有几个短标签，光看它用户不知道你在问什么。' +
      '出完选项后你就停下来等，不要自己替他选。',
    parameters: Type.Object({
      choices: Type.Array(
        Type.Object({
          id: Type.String({ description: '选项的机器可读标识，短、稳定、无空格' }),
          label: Type.String({ description: '显示给用户看的中文文字' }),
        }),
        { minItems: 2, maxItems: 6 },
      ),
    }),
  },
  {
    name: TOOL_SEARCH_MATERIALS,
    description: [
      '在**用户自己上传的资料**（书、笔记、论文）里检索相关段落。',
      '当用户的问题涉及他上传过的内容、或者你打算引用某本书某段原文时，用它去查。',
      '⚠️ 不要凭记忆编造书里的内容 —— 查不到就如实说没找到。',
      '查到之后，把引用的段落**用 board_write 写到板上**（标明出自哪本书、哪一节），',
      '再在旁边写你的讲解。用户要看到原文，而不是听你转述。',
    ].join(''),
    parameters: Type.Object({
      query: Type.String({ description: '要查什么，用一句自然语言描述，例如「判别式怎么决定根的个数」' }),
    }),
  },
  {
    name: TOOL_CAPTURE_PAGE,
    description: [
      '拍下**白板当前这一页**（AI 写的内容 + 用户的手写笔迹），把图片交给你看。',
      '当需要看清用户圈了哪里、写了什么、画了什么图，或者要确认自己的板书在屏幕上的样子时，',
      '调用它。返回的是一张图片（如果当前渠道的模型支持多模态图片输入）。',
      '也可以不传参数；若用户一次给了很多笔迹导致看不够清楚，可先拍一次再决定要不要写讲解。',
      '⚠️ 不要为了"看一眼"而反复拍同一页 —— 只在真的需要视觉信息时调用。',
    ].join(''),
    parameters: Type.Object({}),
  },
];
