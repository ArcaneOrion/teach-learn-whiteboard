/**
 * 输入条 + 选项条 + 待发截图（composer）
 *
 * 从 main.ts 拆出来。管「用户怎么把话递给 AI」的全部入口：
 *   · 右侧抽屉里的输入区（回车发送 / Shift+回车换行 / 自动长高）
 *   · 发送/停止按钮（同一个按钮两种作用）
 *   · 「让 AI 看」截图（captureSnapshot / setPending）
 *   · 选项条（AI 出的 ask_user 选择，点选回流成真实用户消息）
 */

import { blobToDataUrl } from '../base64';
import { explainError } from '../ai/errors';
import type { AppState, PendingSnapshot } from './state';
import type { AppElements } from './elements';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { CaptureService } from './capture';
import { runtime } from './runtimeEnv';

export interface AppComposer {
  /** 重新画选项条（板面折叠之后调用） */
  paintChoices: () => void;
  updateSendEnabled: () => void;
  setRunning: (next: boolean) => void;
  captureSnapshot: () => Promise<void>;
  /** 收起输入区（切页后让板面立刻变大，也清掉临时的展开状态） */
  setComposing: (open: boolean) => void;
}

export function createComposer(
  state: AppState,
  el: Pick<
    AppElements,
    | 'sayInput'
    | 'sendBtn'
    | 'lookBtn'
    | 'pendingBar'
    | 'pendingThumb'
    | 'pendingClearBtn'
    | 'choiceBar'
    | 'drawerEl'
    | 'drawerCloseBtn'
    | 'composeToggleBtn'
    | 'captureNowBtn'
  >,
  status: StatusBar,
  capture: CaptureService,
): AppComposer {
  /** 当前应该用哪个模型 —— 从 state 上现取（由 channels.ts 注入） */
  function activeModel(): ReturnType<AppState['activeModel']> {
    return state.activeModel();
  }

  function updateSendEnabled(): void {
    // 运行中：按钮变成「停止」，而且**必须可点** —— 不然模型卡住时用户毫无办法
    if (state.running) {
      el.sendBtn.disabled = state.abortController === null;
      el.sendBtn.title = '停下这一轮';
      el.sayInput.disabled = true;
      el.lookBtn.disabled = true;
      return;
    }

    // 只要「有话说」或者「有截图」就能发 —— 用户可能只是画了个圈，不想打字
    const canSend =
      activeModel() !== null && (el.sayInput.value.trim() !== '' || state.pendingSnapshot !== null);
    el.sendBtn.disabled = !canSend;

    // 灰着的按钮得说明为什么灰着 —— 否则用户只会觉得"这 App 坏了"
    el.sendBtn.title = activeModel() !== null ? '' : '还不能发：先去「⚙️ 渠道」配一个模型渠道';

    el.sayInput.disabled = false;
    el.lookBtn.disabled = false;
  }

  /**
   * 切换「正在跑一轮」的状态。
   *
   * 按钮文案要跟着变 —— 同一个按钮在两种状态下做两件事，
   * 光靠 disable 是表达不出来的（用户会以为它只是还不能点）。
   */
  function setRunning(next: boolean): void {
    state.running = next;
    el.sendBtn.textContent = next ? '⏹ 停止' : '发送';
    el.sendBtn.classList.toggle('btn--danger', next);
    updateSendEnabled();
  }

  /** 设置/清空「待发送的截图」 */
  function setPending(next: PendingSnapshot | null): void {
    state.pendingSnapshot = next;
    if (next === null) {
      el.pendingBar.hidden = true;
      el.pendingThumb.removeAttribute('src');
    } else {
      el.pendingThumb.src = next.dataUrl;
      el.pendingBar.hidden = false;
    }
    updateSendEnabled();
  }

  /**
   * 「让 AI 看」—— 把板面（含用户笔迹）拍成图，存在附件表里，等着一并发送。
   *
   * 图片**立刻落盘**而不是留在内存：这样即使接下来 App 被杀掉，截图也不会丢，
   * 而且 M4 做检索时它已经在那儿了。
   */
  async function captureSnapshot(): Promise<void> {
    if (state.running || state.store === null || state.session === null || state.boardId === '') return;

    el.lookBtn.disabled = true;
    status.setStatus('正在拍板面…');
    try {
      const shot = await capture.captureCurrentPage();
      setPending({ attachmentId: shot.attachmentId, blob: shot.blob, mime: shot.mime, dataUrl: await blobToDataUrl(shot.blob) });
      // 侧栏点 📷 时抽屉可能是收起的：把抽屉打开，用户才看得见
      // 待发送的截图和「发送」按钮（否则会像"点了没反应"）。
      setComposing(true);
      status.setStatus(`这一页已拍好（${Math.max(1, Math.round(shot.blob.size / 1024))} KB）· 写上你想说的再发送`);
      el.sayInput.focus();
    } catch (err) {
      console.error('拍板面失败：', err);
      status.setStatus(`拍板面失败：${explainError(err, runtime())}`);
    } finally {
    el.lookBtn.disabled = false;
  }
  }

  // ── 选项条 ──────────────────────────────────────────────────

  /**
   * 选项条是否被折叠（只留一个小按钮，不挡板面）。
   *
   * 折叠只是**显示形式**：模型给的选项还在（board.choices 没变），
   * 用户想看/想选时点一下就能展开 —— 不是把选项关掉。
   */
  let collapsed = false;
  /** 上一次画的是哪一组选项；新的一组来了就自动展开 */
  let lastChoicesKey = '';

  function paintChoices(): void {
    el.choiceBar.replaceChildren();

    const choices = state.board.choices;
    if (choices === null || choices.length === 0) {
      el.choiceBar.hidden = true;
      el.choiceBar.classList.remove('is-collapsed');
      collapsed = false;
      lastChoicesKey = '';
      return;
    }

    el.choiceBar.hidden = false;

    // 新的一组选项（id 变了）→ 自动展开；同一组被重画（比如画了一笔）→ 保持折叠
    const key = choices.map((c) => c.id).join('|');
    if (key !== lastChoicesKey) {
      lastChoicesKey = key;
      collapsed = false;
    }
    el.choiceBar.classList.toggle('is-collapsed', collapsed);

    if (collapsed) {
      // 折叠态：整条收成一个小按钮，尽量不挡住板面
      const expand = document.createElement('button');
      expand.className = 'btn choicebar__expand';
      expand.type = 'button';
      expand.textContent = `选项（${String(choices.length)}）`;
      expand.setAttribute('aria-label', '展开选项');
      expand.setAttribute('aria-expanded', 'false');
      expand.addEventListener('click', () => {
        collapsed = false;
        paintChoices();
      });
      el.choiceBar.append(expand);
      return;
    }

    /**
     * 前面挂一句「选一个」。
     *
     * 曾经这里只有一排光秃秃的按钮 —— 万一模型忘了先把问题写到板上，
     * 用户看到的就是三个不知所谓的按钮。加一句话很便宜，同一行不额外占高度。
     */
    const hint = document.createElement('span');
    hint.className = 'choicebar__hint';
    hint.textContent = '选一个';
    el.choiceBar.append(hint);

    for (const choice of choices) {
      const btn = document.createElement('button');
      btn.className = 'btn choicebar__choice';
      btn.type = 'button';
      btn.textContent = choice.label;
      btn.addEventListener('click', () => {
        // 点选回流成一条**真实的用户消息**（不是隐藏的 RPC）——
        // 和教学平面的做法一致
        const theLog = state.log;
        if (theLog === null || state.running) return;
        theLog.answer(choice.id);
        state.recompose();
        void state.sendTurn(choice.label);
      });
      el.choiceBar.append(btn);
    }

    /**
     * 折叠键：把选项条收成一个小按钮，别挡着板面。
     *
     * 以前这里是「× 关闭」—— 一点就永远关掉了（要等模型下一轮重新问）。
     * 现在改成折叠：选项还在，想看就看，不想看就收起。
     */
    const collapse = document.createElement('button');
    collapse.className = 'btn choicebar__collapse';
    collapse.type = 'button';
    collapse.textContent = '收起';
    collapse.setAttribute('aria-label', '折叠这些选项');
    collapse.setAttribute('aria-expanded', 'true');
    collapse.title = '折叠起来，不挡屏幕';
    collapse.addEventListener('click', () => {
      collapsed = true;
      paintChoices();
    });
    el.choiceBar.append(collapse);
  }

  // ── 输入条事件 ──────────────────────────────────────────────

  /**
   * 手机上开始打字时，让工具栏先让位。
   *
   * 键盘弹起会把可视高度压掉一半，而工具栏一直占着 171px ——
   * 实测视口 360px 时板面只剩 92px，基本看不到上下文。
   * 那一刻用户是在打字、不是画画，工具条是纯粹的浪费。
   *
   * 样式那边用 `@media (max-width: 480px)` 兜着，宽屏上不会动工具栏。
   * （点板面会让输入框失焦 → 工具栏自动回来，所以想画画随时能画。）
   *
   * ⚠️ 验证边界：自动化环境里 `document.hasFocus()` 是 false，
   * `focus()` 只设 activeElement、**不投递焦点事件** —— 所以这一条
   * 只能用**手动派发 FocusEvent** 来验（验过：类加得上、工具栏确实隐藏）。
   * 真机上手指点一下就会触发，但「真机手感」得你自己确认。
   */
  el.sayInput.addEventListener('focus', () => {
    document.body.classList.add('is-typing');
  });

  el.sayInput.addEventListener('blur', () => {
    document.body.classList.remove('is-typing');
  });

  el.sayInput.addEventListener('keydown', (e) => {
    // 回车发送，Shift+回车换行
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      doSend();
    }
  });

  el.sayInput.addEventListener('input', () => {
    el.sayInput.style.height = 'auto';
    el.sayInput.style.height = `${Math.min(el.sayInput.scrollHeight, 140)}px`;
    updateSendEnabled();
  });

  /** 统一走这里：取出文字和待发送的截图，清空界面，然后发出去 */
  function doSend(): void {
    // 一轮还没跑完就别再发 —— 否则输入条里的话会被清掉，却什么也没做
    if (state.running) return;
    const text = el.sayInput.value;
    const snapshot = state.pendingSnapshot;
    el.sayInput.value = '';
    el.sayInput.style.height = 'auto';
    setPending(null); // 先清空界面，截图已经被 snapshot 变量接住了
    void state.sendTurn(text, snapshot);
  }

  el.sendBtn.addEventListener('click', () => {
    // 同一个按钮两个作用：没在跑就发送，在跑就停下
    if (state.running) {
      state.abortController?.abort();
      status.setStatus('正在停下…');
      return;
    }
    doSend();
  });

  el.lookBtn.addEventListener('click', () => {
    void captureSnapshot();
  });
  // 右侧竖条上的 📷 与抽屉里的「拍下当前页」是同一个动作
  el.captureNowBtn.addEventListener('click', () => {
    void captureSnapshot();
  });

  el.pendingClearBtn.addEventListener('click', () => {
    setPending(null);
    status.setStatus('已取消这张截图');
  });

  // ── 右侧抽屉：工具 + 输入区 ────────────────────────────────
  // 默认收起，板面占满；点 ✎ 打开后：先选笔/颜色，再打字问 AI。
  function setComposing(open: boolean): void {
    el.drawerEl.hidden = !open;
    el.composeToggleBtn.setAttribute('aria-expanded', String(open));
    if (!open) document.body.classList.remove('is-typing');
  }

  el.composeToggleBtn.addEventListener('click', () => {
    setComposing(el.drawerEl.hidden);
  });
  el.drawerCloseBtn.addEventListener('click', () => {
    setComposing(false);
    state.inkHandle?.abort();
  });

  // 收起输入区时清掉键盘标记，让底部笔坞回来
  el.sayInput.addEventListener('blur', () => {
    document.body.classList.remove('is-typing');
  });

  return { paintChoices, updateSendEnabled, setRunning, captureSnapshot, setComposing };
}
