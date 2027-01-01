/** @vitest-environment jsdom */

/**
 * 右侧抽屉 + 选项条常驻 + 截图的交互测试
 *
 * 真实模型实测暴露的坑：`choicebar` 原来放在收起式输入区里，
 * 模型用 ask_user 出选项时被 hidden 的输入区一起藏起来，用户答不上。
 * 这里钉住：选项显示与否只取决于有没有选项，不取决于抽屉是否展开。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createComposer } from './composer';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { CaptureService } from './capture';
import type { StatusBarFull } from './statusBar';

function makeDom() {
  document.body.innerHTML = `
    <section class="drawer" id="drawer" hidden>
      <button id="drawer-close"></button>
      <section class="composer" id="composer">
        <div class="inputbar">
          <textarea id="say"></textarea>
          <button id="look"></button>
          <button id="send"></button>
        </div>
      </section>
    </section>
    <aside class="side-rail">
      <button id="compose-toggle"></button>
      <button id="capture-now"></button>
    </aside>
    <div class="choicebar" id="choicebar" hidden></div>
    <div id="pending" hidden>
      <img id="pending-thumb" />
      <button id="pending-clear"></button>
    </div>
    <section class="palette" id="palette"></section>
  `;
}

function makeHarness(choices: { id: string; label: string }[] | null = null) {
  makeDom();
  const state = {
    board: { title: '', pages: [], choices, snapshots: [], feedback: {} },
    running: false,
    abortController: null,
    pendingSnapshot: null,
    activeModel: () => ({ id: 'm' }),
    log: { answer: vi.fn(), dismissChoices: vi.fn() },
    recompose: vi.fn(),
    sendTurn: vi.fn(),
    store: { putAttachment: vi.fn(async () => {}) },
    session: { id: 's1' },
    boardId: 'b1',
    inkHandle: { abort: vi.fn() },
  } as unknown as AppState;

  const el = {
    sayInput: document.querySelector<HTMLTextAreaElement>('#say')!,
    sendBtn: document.querySelector<HTMLButtonElement>('#send')!,
    lookBtn: document.querySelector<HTMLButtonElement>('#look')!,
    pendingBar: document.querySelector<HTMLElement>('#pending')!,
    pendingThumb: document.querySelector<HTMLImageElement>('#pending-thumb')!,
    pendingClearBtn: document.querySelector<HTMLButtonElement>('#pending-clear')!,
    choiceBar: document.querySelector<HTMLElement>('#choicebar')!,
    drawerEl: document.querySelector<HTMLElement>('#drawer')!,
    drawerCloseBtn: document.querySelector<HTMLButtonElement>('#drawer-close')!,
    composeToggleBtn: document.querySelector<HTMLButtonElement>('#compose-toggle')!,
    captureNowBtn: document.querySelector<HTMLButtonElement>('#capture-now')!,
    paletteEl: document.querySelector<HTMLElement>('#palette')!,
  } as unknown as AppElements;

  const status = { setStatus: vi.fn() } as unknown as StatusBarFull;
  const shot = {
    attachmentId: 'att-1',
    blob: new Blob(['x'], { type: 'image/png' }),
    mime: 'image/png',
    width: 100,
    height: 60,
  };
  const capture = { captureCurrentPage: vi.fn(async () => shot) } as unknown as CaptureService;

  const composer = createComposer(state, el, status, capture);
  return { composer, el, state, capture };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('选项条不被抽屉状态影响', () => {
  it('★ 抽屉收起时选项条仍然显示 —— 否则模型的 ask_user 用户看不到', () => {
    const { composer, el } = makeHarness([
      { id: 'a', label: '继续' },
      { id: 'b', label: '换例子' },
    ]);
    // 抽屉默认收起
    expect(el.drawerEl.hidden).toBe(true);

    composer.paintChoices();

    expect(el.drawerEl.hidden).toBe(true);
    expect(el.choiceBar.hidden).toBe(false);
    expect(el.choiceBar.textContent).toContain('继续');
  });

  it('没有选项时选项条隐藏', () => {
    const { composer, el } = makeHarness(null);
    composer.paintChoices();
    expect(el.choiceBar.hidden).toBe(true);
  });

  it('点选项会把用户的选择送回对话，并清掉选项条', () => {
    const { composer, el, state } = makeHarness([{ id: 'a', label: '继续' }]);
    composer.paintChoices();
    el.choiceBar.querySelector<HTMLButtonElement>('button:not(.choicebar__dismiss)')?.click();

    expect(state.log?.answer).toHaveBeenCalledWith('a');
    expect(state.sendTurn).toHaveBeenCalledWith('继续');
  });
});

describe('右侧抽屉', () => {
  it('默认收起；点「✎」展开、点 × 收起并把状态同步到按钮', () => {
    const { el } = makeHarness(null);
    expect(el.drawerEl.hidden).toBe(true);

    el.composeToggleBtn.click();
    expect(el.drawerEl.hidden).toBe(false);
    expect(el.composeToggleBtn.getAttribute('aria-expanded')).toBe('true');

    el.drawerCloseBtn.click();
    expect(el.drawerEl.hidden).toBe(true);
    expect(el.composeToggleBtn.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('用户截图（一支笔点按）', () => {
  it('点右侧竖条 📷 会拍下当前页并放进待发送区', async () => {
    const { el, capture, state } = makeHarness(null);
    el.captureNowBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    expect(capture.captureCurrentPage).toHaveBeenCalledTimes(1);
    expect(state.pendingSnapshot?.attachmentId).toBe('att-1');
    expect(el.pendingBar.hidden).toBe(false);
    // 抽屉要自动打开，否则用户看不到"待发送"和发送按钮
    expect(el.drawerEl.hidden).toBe(false);
  });

  it('拍下后即使不写字也能发送', async () => {
    const { el, capture } = makeHarness(null);
    el.captureNowBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(capture.captureCurrentPage).toHaveBeenCalled();
    // 发送按钮变为可用（有截图即可）
    expect(el.sendBtn.disabled).toBe(false);
  });

  it('取消待发送截图会隐藏待发区', async () => {
    const { el, state } = makeHarness(null);
    el.captureNowBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    el.pendingClearBtn.click();
    expect(state.pendingSnapshot).toBeNull();
    expect(el.pendingBar.hidden).toBe(true);
  });
});

describe('选项条关闭键（不想选、自己说）', () => {
  it('★ 选项条上有「×」关闭键，点它记一条 dismiss 事件并收起选项条', () => {
    const { composer, el, state } = makeHarness([{ id: 'a', label: '继续' }]);
    composer.paintChoices();
    const dismiss = el.choiceBar.querySelector<HTMLButtonElement>('.choicebar__dismiss');
    expect(dismiss).not.toBeNull();

    dismiss!.click();

    expect((state.log as unknown as { dismissChoices: ReturnType<typeof vi.fn> }).dismissChoices).toHaveBeenCalled();
    expect(state.recompose).toHaveBeenCalled();
    // 点关闭不会替你选任何一项，也不会发消息
    expect(state.sendTurn).not.toHaveBeenCalled();
  });

  it('关闭键不会被误当成立即点选某一项', () => {
    const { composer, el, state } = makeHarness([{ id: 'a', label: '继续' }]);
    composer.paintChoices();
    el.choiceBar.querySelector<HTMLButtonElement>('.choicebar__dismiss')!.click();
    expect((state.log as unknown as { answer: ReturnType<typeof vi.fn> }).answer).not.toHaveBeenCalled();
  });
});
