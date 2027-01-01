/** @vitest-environment jsdom */

/**
 * 渠道设置面板：编辑已有渠道
 *
 * 真实使用里渠道一填错就要删掉重来 —— 所以必须能改。
 * 这里钉住：
 *   · 点「编辑」回填名称/URL/模型，Key 不回显、留空表示不改
 *   · 保存走 onUpdate（id 不变），不是新增
 *   · 可以关掉多模态图片输入
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChannelConfig } from '../ai/channels';
import { SettingsPanel, formatHeaders, parseHeaders } from './settingsPanel';

// jsdom 没实现 <dialog> 的 showModal/close —— 这是测试环境缺口，不是代码问题
if (typeof HTMLDialogElement !== 'undefined') {
  if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
  }
  if (typeof HTMLDialogElement.prototype.close !== 'function') {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  }
}

function makeDom() {
  document.body.innerHTML = `
    <dialog id="settings">
      <button id="close-settings"></button>
      <div id="channel-list"></div>
      <h3 id="f-form-title"></h3>
      <div>
        <input id="f-name" />
        <input id="f-url" />
        <input id="f-key" />
        <input id="f-models" />
        <input id="f-vision" type="checkbox" checked />
        <input id="f-native" type="checkbox" />
        <details id="f-advanced">
          <input id="f-timeout" type="number" />
          <input id="f-retries" type="number" />
          <input id="f-context" type="number" />
          <input id="f-maxtokens" type="number" />
          <input id="f-temperature" type="number" />
          <select id="f-reasoning"><option value=""></option><option value="yes"></option><option value="no"></option></select>
          <textarea id="f-headers"></textarea>
          <textarea id="f-params"></textarea>
          <input id="f-thinking" />
          <select id="f-effort"><option value=""></option><option value="yes"></option><option value="no"></option></select>
          <select id="f-usage"><option value=""></option><option value="yes"></option><option value="no"></option></select>
          <select id="f-cache"><option value=""></option><option value="none"></option><option value="short"></option><option value="long"></option></select>
          <select id="f-maxfield"><option value=""></option><option value="max_tokens"></option><option value="max_completion_tokens"></option></select>
        </details>
        <button id="f-add"></button>
        <button id="f-cancel" hidden></button>
        <p id="f-error"></p>
      </div>
    </dialog>
  `;
}

interface Harness {
  panel: SettingsPanel;
  channels: ChannelConfig[];
  onAdd: ReturnType<typeof vi.fn>;
  onUpdate: ReturnType<typeof vi.fn>;
  setKey: ReturnType<typeof vi.fn>;
}

async function setup(): Promise<Harness> {
  makeDom();
  const channels: ChannelConfig[] = [
    {
      id: 'ch-1',
      name: 'ModelScope',
      baseUrl: 'https://api-inference.modelscope.cn/v1',
      modelIds: ['deepseek-ai/DeepSeek-V4.1-Flash-1017'],
      kind: 'user',
      unstable: false,
    },
  ];
  const onAdd = vi.fn(async () => {});
  const onUpdate = vi.fn(async (channel: ChannelConfig) => {
    const at = channels.findIndex((c) => c.id === channel.id);
    if (at !== -1) channels[at] = channel;
  });
  const setKey = vi.fn(async () => {});

  const panel = new SettingsPanel(
    {
      onOpen: async () => channels,
      newId: () => 'ch-new',
      onAdd,
      onUpdate,
      onRemove: vi.fn(async () => {}),
    },
    setKey,
  );
  await panel.open();
  return { panel, channels, onAdd, onUpdate, setKey };
}

function query<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (el === null) throw new Error(`找不到 ${selector}`);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('渠道编辑', () => {
  it('列表每一行都有「编辑」按钮', async () => {
    await setup();
    const buttons = [...document.querySelectorAll('#channel-list button')].map((b) => b.textContent);
    expect(buttons).toContain('编辑');
    expect(buttons).toContain('删除');
  });

  it('★ 点编辑回填表单；Key 不回显、留空表示不改', async () => {
    await setup();
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();

    expect(query<HTMLInputElement>('#f-name').value).toBe('ModelScope');
    expect(query<HTMLInputElement>('#f-url').value).toBe('https://api-inference.modelscope.cn/v1');
    expect(query<HTMLInputElement>('#f-models').value).toBe('deepseek-ai/DeepSeek-V4.1-Flash-1017');
    expect(query<HTMLInputElement>('#f-key').value).toBe('');
    expect(query<HTMLInputElement>('#f-key').placeholder).toContain('不改');
    expect(query<HTMLElement>('#f-form-title').textContent).toBe('编辑渠道');
    expect(query<HTMLElement>('#f-add').textContent).toBe('保存修改');
    expect(query<HTMLElement>('#f-cancel').hidden).toBe(false);
  });

  it('★ 保存修改走 onUpdate，id 不变；Key 留空则不改 Key', async () => {
    const h = await setup();
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();

    query<HTMLInputElement>('#f-name').value = '改过的名字';
    query<HTMLInputElement>('#f-url').value = 'https://new.example/v1';
    query<HTMLInputElement>('#f-models').value = 'model-a, model-b';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(h.onAdd).not.toHaveBeenCalled();
    expect(h.onUpdate).toHaveBeenCalledTimes(1);
    const updated = h.onUpdate.mock.calls[0]?.[0] as ChannelConfig;
    expect(updated.id).toBe('ch-1');
    expect(updated.name).toBe('改过的名字');
    expect(updated.baseUrl).toBe('https://new.example/v1');
    expect(updated.modelIds).toEqual(['model-a', 'model-b']);
    expect(h.setKey).not.toHaveBeenCalled();
  });

  it('可以把多模态关掉；取消编辑回到新增表单', async () => {
    const h = await setup();
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    query<HTMLInputElement>('#f-vision').checked = false;
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onUpdate.mock.calls[0]?.[0] as ChannelConfig).supportsVision).toBe(false);

    // 再次编辑后取消
    const editAgain = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    editAgain?.click();
    query<HTMLButtonElement>('#f-cancel').click();
    expect(query<HTMLElement>('#f-form-title').textContent).toBe('添加一个渠道');
    expect(query<HTMLElement>('#f-add').textContent).toBe('保存这个渠道');
    expect(query<HTMLInputElement>('#f-name').value).toBe('');
  });

  it('新增时带多模态开关（默认开）', async () => {
    const h = await setup();
    query<HTMLInputElement>('#f-name').value = '新渠道';
    query<HTMLInputElement>('#f-url').value = 'https://x/v1';
    query<HTMLInputElement>('#f-models').value = 'm';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(h.onAdd).toHaveBeenCalledTimes(1);
    expect((h.onAdd.mock.calls[0]?.[0] as ChannelConfig).supportsVision).toBe(true);
  });
});

describe('DSH 风格的请求配置（高级选项）', () => {
  function fillBasics() {
    query<HTMLInputElement>('#f-name').value = 'SenseNova';
    query<HTMLInputElement>('#f-url').value = 'https://token.sensenova.cn/v1';
    query<HTMLInputElement>('#f-models').value = 'sensenova-6.9-flash';
  }

  it('★ 新增渠道时把超时/重试/上下文窗口/最大输出/温度/推理/请求头/采样参数都存下来', async () => {
    const h = await setup();
    fillBasics();
    query<HTMLInputElement>('#f-timeout').value = '120000';
    query<HTMLInputElement>('#f-retries').value = '0';
    query<HTMLInputElement>('#f-context').value = '1048576';
    query<HTMLInputElement>('#f-maxtokens').value = '32768';
    query<HTMLInputElement>('#f-temperature').value = '0.3';
    query<HTMLSelectElement>('#f-reasoning').value = 'yes';
    query<HTMLTextAreaElement>('#f-headers').value = 'X-Api-Version: 2024-01-01\nX-Trace: on';
    query<HTMLTextAreaElement>('#f-params').value = '{"top_p": 0.9, "top_k": 40}';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    const ch = h.onAdd.mock.calls[0]?.[0] as ChannelConfig;
    expect(ch.timeoutMs).toBe(120000);
    expect(ch.maxRetries).toBe(0);
    expect(ch.contextWindow).toBe(1048576);
    expect(ch.maxTokens).toBe(32768);
    expect(ch.temperature).toBe(0.3);
    expect(ch.reasoning).toBe(true);
    expect(ch.headers).toEqual({ 'X-Api-Version': '2024-01-01', 'X-Trace': 'on' });
    expect(ch.samplingParams).toEqual({ top_p: 0.9, top_k: 40 });
  });

  it('留空的高级选项不写进配置（不盖掉默认）', async () => {
    const h = await setup();
    fillBasics();
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    const ch = h.onAdd.mock.calls[0]?.[0] as ChannelConfig;
    expect('timeoutMs' in ch).toBe(false);
    expect('maxRetries' in ch).toBe(false);
    expect('headers' in ch).toBe(false);
    expect('samplingParams' in ch).toBe(false);
  });

  it('编辑已有渠道时回填这些字段，保存后保留', async () => {
    const h = await setup();
    h.channels[0]!.timeoutMs = 45000;
    h.channels[0]!.maxRetries = 3;
    h.channels[0]!.headers = { 'X-Api-Version': '2024-01-01' };
    h.channels[0]!.temperature = 0.5;
    h.channels[0]!.samplingParams = { top_p: 0.8 };
    h.channels[0]!.reasoning = true;

    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();

    expect(query<HTMLInputElement>('#f-timeout').value).toBe('45000');
    expect(query<HTMLInputElement>('#f-retries').value).toBe('3');
    expect(query<HTMLInputElement>('#f-temperature').value).toBe('0.5');
    expect(query<HTMLSelectElement>('#f-reasoning').value).toBe('yes');
    expect(query<HTMLTextAreaElement>('#f-headers').value).toBe('X-Api-Version: 2024-01-01');
    expect(query<HTMLTextAreaElement>('#f-params').value).toBe('{"top_p":0.8}');

    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    const updated = h.onUpdate.mock.calls[0]?.[0] as ChannelConfig;
    expect(updated.timeoutMs).toBe(45000);
    expect(updated.headers).toEqual({ 'X-Api-Version': '2024-01-01' });
    expect(updated.samplingParams).toEqual({ top_p: 0.8 });
  });

  it('请求头格式不对会报错，不会静默丢掉', async () => {
    const h = await setup();
    fillBasics();
    query<HTMLTextAreaElement>('#f-headers').value = '这不是一个头';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(h.onAdd).not.toHaveBeenCalled();
    expect(query<HTMLElement>('#f-error').textContent).toContain('请求头格式不对');
  });

  it('采样参数不是合法 JSON 会报错', async () => {
    const h = await setup();
    fillBasics();
    query<HTMLTextAreaElement>('#f-params').value = '{top_p: 0.9}';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    expect(h.onAdd).not.toHaveBeenCalled();
    expect(query<HTMLElement>('#f-error').textContent).toContain('JSON');
  });
});

describe('parseHeaders / formatHeaders', () => {
  it('解析每行一个 Key: Value，忽略空行', () => {
    expect(parseHeaders('X-A: 1\n\nX-B: 2\n')).toEqual({ headers: { 'X-A': '1', 'X-B': '2' } });
  });

  it('值里可以有冒号（比如 URL）', () => {
    expect(parseHeaders('X-Origin: https://a.b/c')).toEqual({
      headers: { 'X-Origin': 'https://a.b/c' },
    });
  });

  it('没有冒号的行报错', () => {
    expect(parseHeaders('oops').error).toContain('格式不对');
  });

  it('空文本 = 不配置请求头', () => {
    expect(parseHeaders('  \n ')).toEqual({});
  });

  it('格式化后能解析回来（往返一致）', () => {
    const src = { 'X-A': '1', 'X-B': 'two' };
    expect(parseHeaders(formatHeaders(src)).headers).toEqual(src);
  });
});

describe('compat 兼容选项', () => {
  it('保存 thinkingFormat / supportsReasoningEffort / supportsUsageInStreaming', async () => {
    const h = await setup();
    query<HTMLInputElement>('#f-name').value = 'SN';
    query<HTMLInputElement>('#f-url').value = 'https://token.sensenova.cn/v1';
    query<HTMLInputElement>('#f-models').value = 'sensenova-6.9-flash';
    query<HTMLInputElement>('#f-thinking').value = 'deepseek';
    query<HTMLSelectElement>('#f-effort').value = 'no';
    query<HTMLSelectElement>('#f-usage').value = 'yes';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    const ch = h.onAdd.mock.calls[0]?.[0] as ChannelConfig;
    expect(ch.compat).toEqual({
      thinkingFormat: 'deepseek',
      supportsReasoningEffort: false,
      supportsUsageInStreaming: true,
    });
  });

  it('自动判断时 compat 不出现', async () => {
    const h = await setup();
    query<HTMLInputElement>('#f-name').value = 'SN';
    query<HTMLInputElement>('#f-url').value = 'https://token.sensenova.cn/v1';
    query<HTMLInputElement>('#f-models').value = 'm';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onAdd.mock.calls[0]?.[0] as ChannelConfig).compat).toBeUndefined();
  });
});

describe('编辑时清空高级字段会真的删掉', () => {
  it('★ 把超时/请求头清空后保存，配置里不再有它们（不会残留旧值）', async () => {
    const h = await setup();
    h.channels[0]!.timeoutMs = 45000;
    h.channels[0]!.headers = { 'X-Old': '1' };
    h.channels[0]!.cacheRetention = 'long';

    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    query<HTMLInputElement>('#f-timeout').value = '';
    query<HTMLTextAreaElement>('#f-headers').value = '';
    query<HTMLSelectElement>('#f-cache').value = '';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));

    const updated = h.onUpdate.mock.calls[0]?.[0] as ChannelConfig;
    expect(updated.timeoutMs).toBeUndefined();
    expect(updated.headers).toBeUndefined();
    expect(updated.cacheRetention).toBeUndefined();
    expect('timeoutMs' in updated).toBe(false);
  });

  it('cacheRetention 能保存并回填', async () => {
    const h = await setup();
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    query<HTMLSelectElement>('#f-cache').value = 'long';
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onUpdate.mock.calls[0]?.[0] as ChannelConfig).cacheRetention).toBe('long');
  });
});

describe('maxTokensField（商汤实测用 max_tokens）', () => {
  it('选择后写进 compat.maxTokensField，并能回填', async () => {
    const h = await setup();
    h.channels[0]!.compat = { maxTokensField: 'max_tokens' };
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    expect(query<HTMLSelectElement>('#f-maxfield').value).toBe('max_tokens');
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onUpdate.mock.calls[0]?.[0] as ChannelConfig).compat).toEqual({
      maxTokensField: 'max_tokens',
    });
  });
});

describe('「走原生网络」开关', () => {
  it('★ 勾上后渠道带上 nativeHttp，取消勾选会删掉', async () => {
    const h = await setup();
    query<HTMLInputElement>('#f-name').value = 'SenseNova';
    query<HTMLInputElement>('#f-url').value = 'https://token.sensenova.cn/v1';
    query<HTMLInputElement>('#f-models').value = 'sensenova-6.9-flash';
    query<HTMLInputElement>('#f-native').checked = true;
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onAdd.mock.calls[0]?.[0] as ChannelConfig).nativeHttp).toBe(true);

    // 编辑：取消勾选 → 字段消失
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    expect(query<HTMLInputElement>('#f-native').checked).toBe(false);
    query<HTMLButtonElement>('#f-add').click();
    await new Promise((r) => setTimeout(r, 0));
    expect((h.onUpdate.mock.calls[0]?.[0] as ChannelConfig).nativeHttp).toBeUndefined();
  });

  it('编辑时能回填 nativeHttp=true', async () => {
    const h = await setup();
    h.channels[0]!.nativeHttp = true;
    const edit = [...document.querySelectorAll<HTMLButtonElement>('#channel-list button')].find(
      (b) => b.textContent === '编辑',
    );
    edit?.click();
    expect(query<HTMLInputElement>('#f-native').checked).toBe(true);
  });
});
