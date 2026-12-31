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
import { SettingsPanel } from './settingsPanel';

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
