/**
 * 一次对话回合（sendTurn）
 *
 * 从 main.ts 拆出来。整个 App 最长的一个函数：
 * 用户发话（可选带截图）→ 记事件 → 装上下文 → 跑 agent 回路 →
 * 流式回填 transcript → 归档持久历史。
 */

import type { Context } from '@earendil-works/pi-ai';

import { blobToBase64 } from '../base64';
import { runTurn } from '../ai/agent';
import { nativeFetch } from '../ai/nativeFetch';
import { boardTools } from '../ai/tools';
import { explainError } from '../ai/errors';
import { describeUserTurn, systemPrompt } from '../ai/prompt';
import { foldSystemIntoUser, trimMessages } from '../ai/context';
import type { TranscriptTurn } from '../ui/transcriptPanel';
import type { AppState, PendingSnapshot } from './state';
import type { StatusBarFull as StatusBar } from './statusBar';
import type { ToolExecutors } from './toolExec';
import { describeTool, runtime } from './runtimeEnv';
import { DEMO_CHANNEL_ID } from './channels';
import { pageOf } from '../core/board';
import { pageFill } from '../core/pages';

export interface AppTurn {
  sendTurn: (rawText: string, snapshot?: PendingSnapshot | null) => Promise<void>;
}

export function createTurn(
  state: AppState,
  status: StatusBar,
  transcript: TranscriptTurn[],
  transcriptPanel: { notify: () => void } | null,
  tools: ToolExecutors,
  setRunning: (next: boolean) => void,
): AppTurn {
  async function sendTurn(rawText: string, snapshot: PendingSnapshot | null = null): Promise<void> {
    if (state.running) return;
    const theLog = state.log;
    const model = state.activeModel();
    if (theLog === null || model === null) return;

    const text = rawText.trim();
    // 没打字也不算错 —— 用户可能只是画了个圈就想让 AI 看
    if (text === '' && snapshot === null) return;

    state.running = true;
    state.abortController = new AbortController();
    // 新一轮从用户正在看的这一页开始；模型自己调用 new_page 时才会往后翻
    state.aiPageId = state.currentPageId;
    const signal = state.abortController.signal;
    setRunning(true);
    status.setStatus(snapshot === null ? '正在思考…' : '正在把截图发给模型…');

    const textForModel =
      text !== ''
        ? describeUserTurn({ text, strokeCount: 0 })
        : '（用户没有打字，只发了一张板面截图 —— 留意他在上面圈了什么、写了什么）';

    // ① 先记事件。截图和文字是同一次发送，所以只记**一条**
    if (snapshot === null) {
      theLog.say(textForModel);
    } else {
      theLog.snapshot({
        attachmentId: snapshot.attachmentId,
        text: text === '' ? null : text,
        pageId: state.currentPageId,
      });
    }
    state.recompose();

    // ② 系统提示词每轮刷新 —— 区域列表会变，模型要知道现在能 set 哪些区域
    const aiPageId = state.aiPageId !== '' ? state.aiPageId : state.currentPageId;
    const aiPage = pageOf(state.board, aiPageId);
    const regions = aiPage.blocks.map((b) => b.region).filter((r): r is string => r !== null);
    const aiPageIndex = state.board.pages.findIndex((p) => p.id === aiPage.id);
    const materialCount = state.store === null ? 0 : (await state.store.listDocs()).length;
    const pages = state.board.pages.map((page, index) => ({
      number: index + 1,
      regions: page.blocks.map((b) => b.region).filter((r): r is string => r !== null),
    }));
    const sp = systemPrompt({
      boardTitle: state.board.title,
      regions,
      pageNumber: aiPageIndex + 1,
      pageCount: state.board.pages.length,
      pageFill: pageFill(aiPage),
      pages,
      materialCount,
    });

    // ③ 用户消息。有截图时，文字和图片放在**同一条消息**里
    try {
      if (snapshot === null) {
        state.conversation.messages.push({ role: 'user', content: textForModel, timestamp: Date.now() });
      } else {
        const base64 = await blobToBase64(snapshot.blob);
        state.conversation.messages.push({
          role: 'user',
          content: [
            { type: 'text', text: textForModel },
            { type: 'image', data: base64, mimeType: snapshot.mime },
          ],
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      console.error('准备截图失败：', err);
      status.setStatus(`出错：${explainError(err, runtime())}`);
      state.abortController = null;
      setRunning(false);
      return;
    }

    // ④ 演示渠道需要按用户输入重新装填剧本
    if (state.activeChannelId === DEMO_CHANNEL_ID && state.demo !== null) state.demo.arm(textForModel);

    const models = state.registry?.models;
    if (models === undefined) {
      state.abortController = null;
      setRunning(false);
      return;
    }

    /**
     * ⑤ 组请求。**不发 `system` 角色** —— 不少 OpenAI 兼容端点（实测 ModelScope）
     *    对 system 兼容得不好，会直接报错。把提示词折成一条普通 user 消息放在
     *    最前面，是所有端点都认的老格式。
     *
     *    折出来的是拷贝，持久历史里不带这句话，所以每轮重折不会越折越多。
     *    顺手把截断也真正用上：历史不截的话，板聊得越久越贵、越慢，最后爆窗口。
     */
    const history = trimMessages(state.conversation.messages);
    const folded = foldSystemIntoUser(history, sp);
    const request: Context = { messages: folded.messages, tools: boardTools };

    /**
     * 这一轮的「回答 + 思考」记录。
     *
     * 先进数组再流式填 —— 这样用户中途点开 💬 就能看到正在进行的内容，
     * 而不是等整轮结束才突然冒出来。
     */
    const turn: TranscriptTurn = {
      at: Date.now(),
      question: text,
      answer: '',
      thinking: '',
      tools: [],
    };
    transcript.push(turn);
    transcriptPanel?.notify();

    try {
      const result = await runTurn({
        models,
        model,
        context: request,
        execute: tools.executeTool,
        signal,
        requestOptions: channelRequestOptions(state),
        ...(channelNativeHttp(state) ? { fetch: nativeFetch(globalThis.fetch, channelTimeoutMs(state)) } : {}),
        onTextDelta: (delta) => {
          turn.answer += delta;
          transcriptPanel?.notify();
        },
        onThinkingDelta: (delta) => {
          turn.thinking += delta;
          transcriptPanel?.notify();
        },
        onToolCall: (name) => {
          turn.tools.push(name);
          transcriptPanel?.notify();
          // ⚠️ 别用「不是 board_write 就是出选项」这种二分 ——
          //    加了 search_materials 之后，查资料也会被说成"正在出选项"
          status.setStatus(describeTool(name));
        },
      });

      if (result.awaitingUser === true) {
        status.setStatus('等你选一个选项');
      } else if (result.stopReason === 'toolUse') {
        status.setStatus(`停下了（转了 ${result.steps} 圈还没结束，可能陷入循环）`);
      } else {
        status.setStatus(`就绪 · 本轮 ${result.toolCalls} 次工具调用`);
      }
    } catch (err) {
      // 用户自己按的停止不算"出错" —— 别用红字吓他
      if (signal.aborted) {
        turn.error = '已停下。';
        status.setStatus('已停下。板上已经写上去的内容会留着。');
      } else {
        console.error('对话失败：', err);
        const reason = explainError(err, runtime());
        // 面板里留原始信息，状态条上说人话 —— 排查时两边都要看
        turn.error = `${reason}\n（原始错误：${err instanceof Error ? err.message : String(err)}）`;
        status.setStatus(`出错：${reason}`);
      }
    } finally {
      // 这一轮新产生的消息（模型回复、工具结果）要归档回持久历史。
      // 放在 finally：中途「停下」也一样，否则模型下一轮就不知道刚才写到哪了。
      // 开头那 N 条是我们临时拼进去的（折叠的提示词 + 截断后的历史），跳过它们。
      const fresh = request.messages.slice(folded.messages.length);
      state.conversation.messages = [...history, ...fresh];
      // 这一轮结束了，让面板做最后一次刷新（节流可能把最后一段内容攒着没画）
      transcriptPanel?.notify();
      state.abortController = null;
      setRunning(false);
    }
  }

  return { sendTurn };
}

/**
 * 当前渠道是否要「走原生网络」（绕过 WebView 的 CORS 检查）。
 *
 * 只认用户自己配的渠道 —— 内置/演示渠道不走网络。
 */
export function channelNativeHttp(state: AppState): boolean {
  const channel = state.userChannels.find((c) => c.id === state.activeChannelId);
  return channel?.nativeHttp === true;
}

/**
 * 从当前渠道读出请求级选项。
 *
 * 这些都是 DSH 里 provider profile 的字段；这里按渠道配置透传给 pi-ai。
 * 只传有值的 —— 传 `undefined` 会被当成"显式未设置"，反而盖掉 SDK 默认。
 */
export function channelRequestOptions(state: AppState): {
  timeoutMs?: number;
  maxRetries?: number;
  temperature?: number;
  samplingParams?: Record<string, unknown>;
  cacheRetention?: 'none' | 'short' | 'long';
} {
  const channel = state.userChannels.find((c) => c.id === state.activeChannelId);
  if (channel === undefined) return {};
  const out: {
    timeoutMs?: number;
    maxRetries?: number;
    temperature?: number;
    samplingParams?: Record<string, unknown>;
    cacheRetention?: 'none' | 'short' | 'long';
  } = {};
  if (typeof channel.timeoutMs === 'number' && channel.timeoutMs > 0) out.timeoutMs = channel.timeoutMs;
  if (typeof channel.maxRetries === 'number' && channel.maxRetries >= 0) out.maxRetries = channel.maxRetries;
  if (typeof channel.temperature === 'number') out.temperature = channel.temperature;
  if (channel.samplingParams !== undefined) out.samplingParams = channel.samplingParams;
  if (channel.cacheRetention !== undefined) out.cacheRetention = channel.cacheRetention;
  return out;
}

/** 当前渠道的超时（给原生请求用；没配就交给原生默认） */
export function channelTimeoutMs(state: AppState): number | undefined {
  const channel = state.userChannels.find((c) => c.id === state.activeChannelId);
  return typeof channel?.timeoutMs === 'number' && channel.timeoutMs > 0
    ? channel.timeoutMs
    : undefined;
}
