/**
 * 工具执行 —— AI 的「画布操作」落到事件日志
 *
 * 从 main.ts 拆出来。模型发来的 board_write / ask_user / search_materials
 * 在这里校验参数、写事件、重画面。注意返回的是 ToolOutcome（回给模型的文本），
 * 不是给用户看的 —— 给用户的看 status.ts 里那套。
 */

import type { ToolOutcome } from '../ai/agent';
import { TOOL_ASK_USER, TOOL_BOARD_WRITE, TOOL_CAPTURE_PAGE, TOOL_SEARCH_MATERIALS } from '../ai/tools';
import { searchMaterials, type MaterialCandidate } from '../core/materials';
import { pageOf } from '../core/board';
import { checkPageCapacity, pageFill } from '../core/pages';
import { blobToBase64 } from '../base64';
import type { AppState } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { AiNotice } from './notice';
import type { CaptureService } from './capture';

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function describeWriteNotice(op: 'append' | 'set' | 'remove', region?: string): string {
  const name = region === undefined || region === '' ? '一块内容' : `「${region}」`;
  if (op === 'set') return `AI 改写了本页的${name}`;
  if (op === 'remove') return `AI 删掉了本页的${name}`;
  return `AI 在本页写了一小块`;
}

export interface ToolExecutors {
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
  searchMaterialsTool: (query: string) => Promise<ToolOutcome>;
}

export function createToolExecutors(
  state: AppState,
  status: StatusBar,
  notice?: AiNotice,
  capture?: CaptureService,
): ToolExecutors {
  /**
   * 执行模型发来的工具调用。
   *
   * ⚠️ 参数要**自己校验**：模型可能少给字段、给错类型。
   * 校验失败不抛异常，而是回一条 isError 的结果 —— 模型往往能自己改对，
   * 而抛异常只会让用户看到一句莫名其妙的报错（见 ai/agent.ts 的说明）。
   */
  async function executeTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    // ⚠️ 现取现用：这是长期存活的回调（挂在对话回路上），不能捕获旧的 log
    const theLog = state.log;
    if (theLog === null) return { result: '板还没准备好', isError: true };
    if (name === TOOL_SEARCH_MATERIALS) {
      const query = asString(args['query']);
      if (query === undefined || query.trim() === '') {
        return { result: 'query 必填：用一句自然语言说明你要查什么', isError: true };
      }
      return searchMaterialsTool(query);
    }

    if (name === TOOL_CAPTURE_PAGE) {
      if (capture === undefined) {
        return { result: '现在还不能截图', isError: true };
      }
      const model = state.activeModel();
      const canSeeImage = model !== null && model.input.includes('image');
      try {
        const shot = await capture.captureCurrentPage();
        theLog.snapshot({
          attachmentId: shot.attachmentId,
          text: '（模型自己拍下这一页看笔迹）',
          pageId: state.currentPageId,
          actor: 'ai',
        });
        state.recompose();
        notice?.show('AI 拍下了这一页来看你的笔迹');
        if (!canSeeImage) {
          return {
            result:
              '已经拍下并保存了这一页，但当前渠道的模型没有开启图片输入，这张图传不过去。' +
              '请用文字描述，或者让用户检查渠道的「模型能看图片」开关。',
            isError: true,
          };
        }
        const data = await blobToBase64(shot.blob);
        return {
          result:
            '已拍下当前这一页（含用户笔迹），图片见下。' +
            '**这是整页**：包括屏幕上没显示出来的下半部分 —— 不要以为图片只含当前可见区域。' +
            '请结合图片看用户圈画、手写和图表。',
          images: [{ data, mimeType: shot.mime }],
        };
      } catch (err) {
        return {
          result: `截图失败：${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }
    }

    if (name === TOOL_BOARD_WRITE) {
      const op = asString(args['op']);
      const region = asString(args['region']);
      const html = asString(args['html']);
      const pageArg = typeof args['page'] === 'number' ? args['page'] : undefined;
      let targetPageId = state.aiPageId !== '' ? state.aiPageId : state.currentPageId;
      if (pageArg !== undefined) {
        const requested = state.board.pages[Math.trunc(pageArg) - 1];
        if (requested === undefined) {
          return {
            result: `没有第 ${String(pageArg)} 页 —— 这块板一共 ${String(state.board.pages.length)} 页。`,
            isError: true,
          };
        }
        targetPageId = requested.id;
      }
      const targetPage = pageOf(state.board, targetPageId);

      // 用户点名了别的页：改完不要把界面硬拽走（他可能正在看这一页），
      // 但要让模型知道自己改的是哪一页。
      const explicitOtherPage = pageArg !== undefined && targetPage.id !== state.aiPageId;

      if (op === 'new_page') {
        // 当前页还是空的就不必再开一页 —— 真实模型实测会因为容量被拒
        // 连续开 3 个空页。空页上翻页只会留下一串空白，没有意义。
        if (targetPage.blocks.length === 0 && targetPage.strokes.length === 0) {
          return {
            result: '这一页还是空的，直接在本页写就好；把内容写满或要开始下一段时再 new_page。',
          };
        }
        // 先开一页，再让模型在下一步写进去；这一轮的 aiPageId 跟着新页走
        const event = theLog.newPage('ai');
        state.aiPageId = event.id;
        state.recompose();
        // 模型决定翻页时把界面也带过去，否则它接着写的块会落在
        // 用户看不见的页上，看起来像"没写出来"
        state.showPage(event.id);
        notice?.show(`AI 翻到了第 ${String(state.board.pages.length)} 页`);
        return {
          result: `已新开第 ${String(state.board.pages.length)} 页（id：${event.id}），现在这一轮继续写到这一页。`,
        };
      }

      if (op === 'delete_page') {
        if (pageArg === undefined) {
          return {
            result: 'op=delete_page 时必须给 page（第几页，从 1 开始）。',
            isError: true,
          };
        }
        if (state.board.pages.length <= 1) {
          return { result: '板上只剩这一页了，不能再删。', isError: true };
        }
        const pageNumber = state.board.pages.findIndex((p) => p.id === targetPage.id) + 1;
        theLog.deletePage(targetPage.id, 'ai');
        // 删掉的是 AI 自己正在写的那一页 → 它下一次写要落到剩下的最后一页
        if (state.aiPageId === targetPage.id) {
          const rest = state.board.pages.filter((p) => p.id !== targetPage.id);
          state.aiPageId = (rest[rest.length - 1] ?? rest[0])?.id ?? state.currentPageId;
        }
        state.recompose();
        // 用户正看着被删的那一页 → 界面自动翻到最近的一页，而不是停在一片空白上
        if (state.currentPageId === targetPage.id) {
          state.showPage(state.aiPageId);
        }
        notice?.show(`AI 删掉了第 ${String(pageNumber)} 页`);
        return {
          result: `已删掉第 ${String(pageNumber)} 页。这块板现在还有 ${String(state.board.pages.length)} 页。`,
        };
      }

      if (op === 'append') {
        if (html === undefined) return { result: 'op=append 时必须给 html', isError: true };
        const tooFull = checkPageCapacity(targetPage, { op: 'append', html });
        if (tooFull !== null) return { result: tooFull, isError: true };
        theLog.aiWrite(
          region === undefined
            ? { op: 'append', html, pageId: targetPage.id }
            : { op: 'append', html, region, pageId: targetPage.id },
        );
      } else if (op === 'set') {
        if (region === undefined) return { result: 'op=set 时必须给 region', isError: true };
        if (html === undefined) return { result: 'op=set 时必须给 html', isError: true };
        const tooFull = checkPageCapacity(targetPage, { op: 'set', region, html });
        if (tooFull !== null) return { result: tooFull, isError: true };
        theLog.aiWrite({ op: 'set', region, html, pageId: targetPage.id });
      } else if (op === 'remove') {
        if (region === undefined) return { result: 'op=remove 时必须给 region', isError: true };
        theLog.aiWrite({ op: 'remove', region, pageId: targetPage.id });
      } else {
        return {
          result: `不认识的 op：${String(op)}。只能是 append / set / remove / new_page。`,
          isError: true,
        };
      }

      state.recompose();
      // 不强行把用户拽回模型那一页：用户可能正翻看旧页。
      // 模型新开页时上面已经主动带过去了；原地改写时本来就在当前页。
      if (op === 'append' || op === 'set' || op === 'remove') {
        if (explicitOtherPage) {
          const number = state.board.pages.findIndex((p) => p.id === targetPage.id) + 1;
          notice?.show(`AI 改了第 ${String(number)} 页（你正看的这一页没动）`);
        } else {
          notice?.show(describeWriteNotice(op, region));
        }
      }

      const current = pageOf(state.board, state.aiPageId);
      const regions = current.blocks.map((b) => b.region ?? '（未命名）').join('、');
      const fill = Math.round(pageFill(current) * 100);
      return {
        result:
          `已经写到第 ${String(state.board.pages.findIndex((p) => p.id === current.id) + 1)} 页了。` +
          `这一页一共 ${String(current.blocks.length)} 块，区域依次是：${regions || '（没有）'}。` +
          `这一页大约用了 ${String(fill)}%。`,
      };
    }

    if (name === TOOL_ASK_USER) {
      const raw = args['choices'];
      if (!Array.isArray(raw) || raw.length === 0) {
        return { result: 'choices 必须是非空数组', isError: true };
      }
      const choices = raw
        .map((c) => {
          const item = c as Record<string, unknown>;
          return { id: asString(item['id']) ?? '', label: asString(item['label']) ?? '' };
        })
        .filter((c) => c.id !== '' && c.label !== '');

      if (choices.length === 0) {
        return { result: 'choices 里每一项都要有 id 和 label', isError: true };
      }

      theLog.aiAsk(choices);
      state.recompose();
      return {
        result: '选项已经显示给用户了，等他点选。现在停下来，不要再写板。',
        stopTurn: true,
      };
    }

    return { result: `没有这个工具：${name}`, isError: true };
  }

  /**
   * 在用户上传的资料里检索，把**原文**回给模型。
   *
   * 注意返回的是原文 + 出处，不是摘要 —— 模型要能引用原话，
   * 而且它接下来应该把这段原文**写到板上**（而不是转述一遍）。
   */
  async function searchMaterialsTool(query: string): Promise<ToolOutcome> {
    const theStore = state.store;
    if (theStore === null) return { result: '存储还没准备好', isError: true };

    const chunks = await theStore.allChunks();
    if (chunks.length === 0) {
      return {
        result: '用户还没有上传任何资料。告诉他去「📚 资料」里导入，或者先用你已有的知识回答。',
      };
    }

    const docs = await theStore.listDocs();
    const titleOf = new Map(docs.map((d) => [d.id, d.title]));

    const candidates: MaterialCandidate[] = chunks.map((c) => ({
      chunkId: c.id,
      docId: c.docId,
      docTitle: titleOf.get(c.docId) ?? '资料',
      heading: c.heading,
      text: c.text,
      page: c.page,
    }));

    const hits = searchMaterials(candidates, query, 4);

    if (hits.length === 0) {
      // 明确告诉它"没找到" —— 不然模型很可能开始编
      return {
        result: `资料里没有和「${query}」相关的段落。别硬编：直接告诉用户没找到，或者用你已有的知识回答并说明这一点。`,
      };
    }

    const body = hits
      .map((hit, i) => {
        // 出处要尽量具体：书名 + 页码 / 小节名，用户才能翻过去
        const where = [
          hit.page === null ? null : `第 ${hit.page} 页`,
          hit.heading === null ? null : hit.heading,
        ]
          .filter((part): part is string => part !== null)
          .join(' · ');
        return `【${i + 1}】出自《${hit.docTitle}》${where === '' ? '' : ` ${where}`}\n${hit.text}`;
      })
      .join('\n\n');

    status.setStatus(`在资料里找到了 ${hits.length} 段相关内容`);
    return {
      result: `找到 ${hits.length} 段相关内容：\n\n${body}\n\n（把要引用的原文用 board_write 写到板上，标明出自哪本书哪一节或第几页。）`,
    };
  }

  return { executeTool, searchMaterialsTool };
}
