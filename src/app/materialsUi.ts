/**
 * 资料（RAG）面板的接线 + 文本/PDF 导入
 *
 * 从 main.ts 拆出来。导入即「切块 + 入库」，PDF 抽文字时记住
 * 每块在第几页 —— 引用原文时才标得出「《书名》第 42 页」。
 */

import { MaterialsPanel } from '../ui/materialsPanel';
import { chunkText } from '../core/materials';
import { extractPdfText, looksLikePdf, pageOfOffset } from '../ui/pdfText';
import { makeId } from '../store/types';
import type { Store } from '../store/types';
import type { StatusBarFull as StatusBar } from './statusBar';

/**
 * 把一份文本存成资料：切块 + 入库。
 *
 * @param pageOf 可选的「字符偏移 → 页码」，PDF 才有
 */
async function importPlainText(
  theStore: Store,
  file: File,
  text: string,
  title?: string,
  pageOf?: (offset: number) => number,
): Promise<string> {
  const drafts = chunkText(text);
  if (drafts.length === 0) return '这个文件里没有可用的文字内容。';

  const docId = makeId('doc');
  const docTitle = title ?? file.name.replace(/\.[^.]+$/, '');

  await theStore.putDoc({
    id: docId,
    userId: 'local',
    title: docTitle,
    fileName: file.name,
    mime: file.type === '' ? 'text/plain' : file.type,
    chars: text.length,
    chunkCount: drafts.length,
    importedAt: Date.now(),
  });

  await theStore.putChunks(
    docId,
    drafts.map((draft, i) => ({
      id: `${docId}-${i}`,
      docId,
      ord: i,
      heading: draft.heading,
      text: draft.text,
      start: draft.start,
      end: draft.end,
      page: pageOf === undefined ? null : pageOf(draft.start),
    })),
  );

  return `已导入《${docTitle}》：${text.length} 字，切成 ${drafts.length} 块。现在问 AI 时它会自己去查。`;
}

/** 导入 PDF：抽文字（按需加载 pdf.js）→ 切块 → 入库，并且**记住每块在第几页** */
async function importPdf(theStore: Store, status: StatusBar, file: File): Promise<string> {
  status.setStatus('正在读 PDF…（第一次会先下载解析库，稍等）');

  const extracted = await extractPdfText(file, {
    onProgress: (done, total) => {
      status.setStatus(`正在读 PDF… 第 ${done}/${total} 页`);
    },
  });

  if (extracted.text.trim() === '') {
    return (
      `${file.name} 里没有抽到文字。多半是**扫描版**（整页是图片，没有文字层）—— ` +
      '这种得走视觉识别，现在还没做。'
    );
  }

  const title = file.name.replace(/\.[^.]+$/, '');
  const message = await importPlainText(theStore, file, extracted.text, title, (offset) =>
    pageOfOffset(extracted.pageStarts, offset),
  );

  return `${message.replace('已导入', `已导入（共 ${extracted.pages} 页）`)}`.replace(
    '现在问 AI 时它会自己去查。',
    '引用时会标出页码。',
  );
}

export function makeMaterialsPanel(state: { store: Store | null }, status: StatusBar): MaterialsPanel {
  const theStore: Store = state.store!; // boot 之后才建面板，store 一定就绪

  return new MaterialsPanel({
    list: () => theStore.listDocs(),

    import: async (file) => {
      if (looksLikePdf(file)) return importPdf(theStore, status, file);

      // 纯文本
      const text = await file.text();
      if (text.trim() === '') {
        return `${file.name} 是空的，或者不是纯文本。扫描版 PDF 也读不出文字（那是图片）。`;
      }
      return importPlainText(theStore, file, text);
    },

    remove: async (docId) => {
      await theStore.deleteDoc(docId);
    },
  });
}
