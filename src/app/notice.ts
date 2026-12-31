/**
 * AI 操作提示 —— 模型动了这一页，轻轻说一声
 *
 * 用户明确不要打断：模型可以自己决定新开一页，或原地改当前页的一块。
 * 但"内容悄悄变了"必须看得见，尤其是 set（改写）和 remove（删除）。
 * 所以这里只做一条不抢焦点的短暂提示，不弹确认、不暂停对话。
 */

export interface AiNotice {
  /** 显示一句话；过几秒自动淡出 */
  show: (text: string) => void;
  /** 立刻收起（切板/翻页时用） */
  hide: () => void;
}

const SHOW_MS = 2800;

export function createAiNotice(el: HTMLElement): AiNotice {
  let timer: number | null = null;

  function hide(): void {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    el.hidden = true;
    el.textContent = '';
  }

  function show(text: string): void {
    if (timer !== null) window.clearTimeout(timer);
    // textContent：这句话可能带模型给的 region 名，绝不能当 HTML
    el.textContent = text;
    el.hidden = false;
    timer = window.setTimeout(() => {
      timer = null;
      el.hidden = true;
    }, SHOW_MS);
  }

  return { show, hide };
}
