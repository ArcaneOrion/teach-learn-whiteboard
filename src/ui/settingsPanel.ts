/**
 * 渠道设置面板
 *
 * 产品定位是 BYOK —— 自己配 Key（产品文档 §3.3）。
 * 所以这个面板**可以直白地暴露技术概念**（Base URL、模型 ID），不做"傻瓜化"包装。
 *
 * ★ 界面上要写清楚的一句话：**Key 只在这台设备上，不会上传。**
 *   这不是口号 —— 代码里根本没有上传 Key 的路径（请求是设备直连模型厂商的）。
 */

import type { ChannelConfig } from '../ai/channels';

/**
 * 解析「每行一个 Key: Value」的额外请求头。
 *
 * 宽容解析：空行忽略；没有冒号的行当作错误（不要静默丢掉 ——
 * 用户填了头却没用上会以为生效了，排查起来很冤）。
 */
export function parseHeaders(text: string): { headers?: Record<string, string>; error?: string } {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const at = line.indexOf(':');
    if (at <= 0) return { error: `请求头格式不对（要写 Key: Value）：${line.slice(0, 24)}` };
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (key === '') return { error: `请求头缺少名字：${line.slice(0, 24)}` };
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? { headers: out } : {};
}

/** 把请求头对象格式化成表单里「每行一个 Key: Value」的文本 */
export function formatHeaders(headers: Record<string, string> | undefined): string {
  if (headers === undefined) return '';
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

/** 把表单里的数字字符串读成 number；空串 = undefined（不覆盖默认） */
function readNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

export interface SettingsPanelCallbacks {
  /** 用户新增了一个渠道 */
  onAdd: (channel: ChannelConfig) => Promise<void>;
  /** 用户改了一个已有渠道（id 不变） */
  onUpdate: (channel: ChannelConfig) => Promise<void>;
  /** 用户删掉了一个渠道 */
  onRemove: (channelId: string) => Promise<void>;
  /** 面板打开时，需要重新读一遍渠道列表 */
  onOpen: () => Promise<readonly ChannelConfig[]>;
  /** 生成一个新渠道的 id */
  newId: () => string;
}

function el<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`设置面板里找不到元素：${selector}`);
  return found;
}

export class SettingsPanel {
  private readonly dialog: HTMLDialogElement;
  private readonly list: HTMLElement;
  /** 表单下方的提示位（校验失败写这里，不用原生弹窗） */
  private readonly errorEl: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly urlInput: HTMLInputElement;
  private readonly keyInput: HTMLInputElement;
  private readonly modelsInput: HTMLInputElement;
  private readonly visionInput: HTMLInputElement;
  private readonly nativeInput: HTMLInputElement;
  private readonly timeoutInput: HTMLInputElement;
  private readonly retriesInput: HTMLInputElement;
  private readonly contextInput: HTMLInputElement;
  private readonly maxTokensInput: HTMLInputElement;
  private readonly temperatureInput: HTMLInputElement;
  private readonly reasoningSelect: HTMLSelectElement;
  private readonly headersInput: HTMLTextAreaElement;
  private readonly paramsInput: HTMLTextAreaElement;
  private readonly thinkingInput: HTMLInputElement;
  private readonly effortSelect: HTMLSelectElement;
  private readonly usageSelect: HTMLSelectElement;
  private readonly cacheSelect: HTMLSelectElement;
  private readonly maxFieldSelect: HTMLSelectElement;
  /** 表单标题（编辑时变成「编辑渠道」） */
  private readonly formTitle: HTMLElement;
  /** 表单提交按钮（编辑时文案变成「保存修改」） */
  private readonly submitBtn: HTMLButtonElement;
  /** 取消编辑按钮（只在编辑时显示） */
  private readonly cancelEditBtn: HTMLButtonElement;
  /** 正在编辑哪个渠道；null = 新增 */
  private editing: ChannelConfig | null = null;

  constructor(
    private readonly callbacks: SettingsPanelCallbacks,
    private readonly setKey: (channelId: string, key: string) => Promise<void>,
  ) {
    this.dialog = el<HTMLDialogElement>(document, '#settings');
    this.list = el<HTMLElement>(this.dialog, '#channel-list');
    this.errorEl = el<HTMLElement>(this.dialog, '#f-error');
    this.nameInput = el<HTMLInputElement>(this.dialog, '#f-name');
    this.urlInput = el<HTMLInputElement>(this.dialog, '#f-url');
    this.keyInput = el<HTMLInputElement>(this.dialog, '#f-key');
    this.modelsInput = el<HTMLInputElement>(this.dialog, '#f-models');
    this.visionInput = el<HTMLInputElement>(this.dialog, '#f-vision');
    this.nativeInput = el<HTMLInputElement>(this.dialog, '#f-native');
    this.timeoutInput = el<HTMLInputElement>(this.dialog, '#f-timeout');
    this.retriesInput = el<HTMLInputElement>(this.dialog, '#f-retries');
    this.contextInput = el<HTMLInputElement>(this.dialog, '#f-context');
    this.maxTokensInput = el<HTMLInputElement>(this.dialog, '#f-maxtokens');
    this.temperatureInput = el<HTMLInputElement>(this.dialog, '#f-temperature');
    this.reasoningSelect = el<HTMLSelectElement>(this.dialog, '#f-reasoning');
    this.headersInput = el<HTMLTextAreaElement>(this.dialog, '#f-headers');
    this.paramsInput = el<HTMLTextAreaElement>(this.dialog, '#f-params');
    this.thinkingInput = el<HTMLInputElement>(this.dialog, '#f-thinking');
    this.effortSelect = el<HTMLSelectElement>(this.dialog, '#f-effort');
    this.usageSelect = el<HTMLSelectElement>(this.dialog, '#f-usage');
    this.cacheSelect = el<HTMLSelectElement>(this.dialog, '#f-cache');
    this.maxFieldSelect = el<HTMLSelectElement>(this.dialog, '#f-maxfield');
    this.formTitle = el<HTMLElement>(this.dialog, '#f-form-title');
    this.submitBtn = el<HTMLButtonElement>(this.dialog, '#f-add');
    this.cancelEditBtn = el<HTMLButtonElement>(this.dialog, '#f-cancel');

    el<HTMLButtonElement>(this.dialog, '#close-settings').addEventListener('click', () => {
      this.dialog.close();
    });
    this.submitBtn.addEventListener('click', () => {
      void this.addFromForm();
    });
    this.cancelEditBtn.addEventListener('click', () => {
      this.stopEditing();
      this.resetForm();
    });
  }

  async open(): Promise<void> {
    this.setError('');
    await this.refresh();
    this.dialog.showModal();
  }

  async refresh(): Promise<void> {
    const channels = await this.callbacks.onOpen();
    this.render(channels);
  }

  /** 把某个已有渠道回填进表单，进入编辑模式 */
  private startEditing(channel: ChannelConfig): void {
    this.editing = channel;
    this.nameInput.value = channel.name;
    this.urlInput.value = channel.baseUrl;
    this.modelsInput.value = channel.modelIds.join(', ');
    this.visionInput.checked = channel.supportsVision !== false;
    this.nativeInput.checked = channel.nativeHttp === true;
    this.timeoutInput.value = channel.timeoutMs === undefined ? '' : String(channel.timeoutMs);
    this.retriesInput.value = channel.maxRetries === undefined ? '' : String(channel.maxRetries);
    this.contextInput.value = channel.contextWindow === undefined ? '' : String(channel.contextWindow);
    this.maxTokensInput.value = channel.maxTokens === undefined ? '' : String(channel.maxTokens);
    this.temperatureInput.value = channel.temperature === undefined ? '' : String(channel.temperature);
    this.reasoningSelect.value =
      channel.reasoning === undefined ? '' : channel.reasoning ? 'yes' : 'no';
    this.headersInput.value = formatHeaders(channel.headers);
    this.paramsInput.value =
      channel.samplingParams === undefined || Object.keys(channel.samplingParams).length === 0
        ? ''
        : JSON.stringify(channel.samplingParams);
    this.thinkingInput.value = channel.compat?.thinkingFormat ?? '';
    this.effortSelect.value =
      channel.compat?.supportsReasoningEffort === undefined
        ? ''
        : channel.compat.supportsReasoningEffort
          ? 'yes'
          : 'no';
    this.usageSelect.value =
      channel.compat?.supportsUsageInStreaming === undefined
        ? ''
        : channel.compat.supportsUsageInStreaming
          ? 'yes'
          : 'no';
    this.cacheSelect.value = channel.cacheRetention ?? '';
    this.maxFieldSelect.value = channel.compat?.maxTokensField ?? '';
    // Key 不回显（密码框），留空表示不改
    this.keyInput.value = '';
    this.keyInput.placeholder = '留空 = 不改原来的 Key';
    this.formTitle.textContent = '编辑渠道';
    this.submitBtn.textContent = '保存修改';
    this.cancelEditBtn.hidden = false;
    this.setError('');
    this.nameInput.focus();
  }

  /** 退出编辑模式（不触碰表单内容） */
  private stopEditing(): void {
    this.editing = null;
    this.keyInput.placeholder = 'sk-…';
    this.formTitle.textContent = '添加一个渠道';
    this.submitBtn.textContent = '保存这个渠道';
    this.cancelEditBtn.hidden = true;
  }

  /** 清空新增/编辑表单 */
  private resetForm(): void {
    this.nameInput.value = '';
    this.urlInput.value = '';
    this.keyInput.value = '';
    this.modelsInput.value = '';
    this.visionInput.checked = true;
    this.nativeInput.checked = false;
    this.timeoutInput.value = '';
    this.retriesInput.value = '';
    this.contextInput.value = '';
    this.maxTokensInput.value = '';
    this.temperatureInput.value = '';
    this.reasoningSelect.value = '';
    this.headersInput.value = '';
    this.paramsInput.value = '';
    this.thinkingInput.value = '';
    this.effortSelect.value = '';
    this.usageSelect.value = '';
    this.cacheSelect.value = '';
    this.maxFieldSelect.value = '';
  }

  private render(channels: readonly ChannelConfig[]): void {
    this.list.replaceChildren();

    if (channels.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      // ⚠️ 别在这里提"开发模式的演示渠道" —— 生产构建里它根本不存在，那句话会说错话
      empty.textContent = '还没有配置任何渠道。在下面添加一个 —— 任何 OpenAI 兼容的端点都行。';
      this.list.append(empty);
      return;
    }

    for (const channel of channels) {
      const row = document.createElement('div');
      row.className = 'channel-row';

      const main = document.createElement('div');
      main.className = 'channel-row__main';

      const name = document.createElement('div');
      name.className = 'channel-row__name';
      name.textContent = channel.name;
      if (channel.unstable) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = '可能不稳定';
        name.append(tag);
      }

      const meta = document.createElement('div');
      meta.className = 'channel-row__meta';
      meta.textContent =
        channel.kind === 'user'
          ? `${channel.baseUrl} · ${channel.modelIds.join(', ') || '（没填模型）'}`
          : '内置渠道 · 无需 Key';

      main.append(name, meta);
      row.append(main);

      if (channel.kind === 'user') {
        const actions = document.createElement('div');
        actions.className = 'channel-row__actions';

        const edit = document.createElement('button');
        edit.className = 'btn';
        edit.type = 'button';
        edit.textContent = '编辑';
        edit.addEventListener('click', () => {
          this.startEditing(channel);
        });
        actions.append(edit);

        const remove = document.createElement('button');
        remove.className = 'btn btn--danger';
        remove.type = 'button';
        remove.textContent = '删除';
        remove.addEventListener('click', () => {
          void this.callbacks.onRemove(channel.id).then(() => this.refresh());
        });
        actions.append(remove);
        row.append(actions);
      }

      this.list.append(row);
    }
  }

  /** 在面板里显示一句提示（代替原生 alert） */
  private setError(text: string): void {
    this.errorEl.textContent = text;
    this.errorEl.classList.toggle('field__error', text !== '');
  }

  private async addFromForm(): Promise<void> {
    const name = this.nameInput.value.trim();
    const baseUrl = this.urlInput.value.trim();
    const key = this.keyInput.value.trim();
    const modelIds = this.modelsInput.value
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');

    if (name === '' || baseUrl === '' || modelIds.length === 0) {
      /**
       * ⚠️ 不要用 `window.alert`。
       *
       * 两个问题：① **它会阻塞浏览器自动化**（我自己就验不了这个表单了）
       * ② 原生弹窗在手机上盖住界面、样式不受控，和 App 其它提示也不一致。
       * 面板里本来就有一行位置可以放提示，写在那儿就好。
       */
      this.setError('名称、Base URL、模型 ID 都要填。');
      return;
    }
    this.setError('');

    // ── 高级选项（都可留空 = 用默认）──
    const timeoutMs = readNumber(this.timeoutInput.value);
    const maxRetries = readNumber(this.retriesInput.value);
    const contextWindow = readNumber(this.contextInput.value);
    const maxTokens = readNumber(this.maxTokensInput.value);
    const temperature = readNumber(this.temperatureInput.value);
    if (Number.isNaN(timeoutMs ?? 0) || Number.isNaN(maxRetries ?? 0) ||
        Number.isNaN(contextWindow ?? 0) || Number.isNaN(maxTokens ?? 0) ||
        Number.isNaN(temperature ?? 0)) {
      this.setError('高级选项里的数字没填对（留空 = 用默认，不要填文字）。');
      return;
    }
    if (temperature !== undefined && (temperature < 0 || temperature > 2)) {
      this.setError('温度要在 0~2 之间。');
      return;
    }
    const parsedHeaders = parseHeaders(this.headersInput.value);
    if (parsedHeaders.error !== undefined) {
      this.setError(parsedHeaders.error);
      return;
    }
    let samplingParams: Record<string, unknown> | undefined;
    const paramsText = this.paramsInput.value.trim();
    if (paramsText !== '') {
      try {
        const parsed: unknown = JSON.parse(paramsText);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          this.setError('额外请求参数要是一个 JSON 对象，例如 {"top_p": 0.9}。');
          return;
        }
        samplingParams = parsed as Record<string, unknown>;
      } catch {
        this.setError('额外请求参数不是合法 JSON。');
        return;
      }
    }
    const reasoningValue = this.reasoningSelect.value;
    const reasoning =
      reasoningValue === '' ? undefined : reasoningValue === 'yes';
    const thinkingFormat = this.thinkingInput.value.trim();
    const compat: NonNullable<ChannelConfig['compat']> = {};
    if (thinkingFormat !== '') compat.thinkingFormat = thinkingFormat;
    if (this.effortSelect.value !== '') compat.supportsReasoningEffort = this.effortSelect.value === 'yes';
    if (this.usageSelect.value !== '') compat.supportsUsageInStreaming = this.usageSelect.value === 'yes';
    if (this.maxFieldSelect.value !== '') compat.maxTokensField = this.maxFieldSelect.value;

    const vision = this.visionInput.checked;
    const nativeHttp = this.nativeInput.checked;
    const advanced: Partial<ChannelConfig> = {};
    if (timeoutMs !== undefined) advanced.timeoutMs = timeoutMs;
    if (maxRetries !== undefined) advanced.maxRetries = maxRetries;
    if (contextWindow !== undefined) advanced.contextWindow = contextWindow;
    if (maxTokens !== undefined) advanced.maxTokens = maxTokens;
    if (temperature !== undefined) advanced.temperature = temperature;
    if (reasoning !== undefined) advanced.reasoning = reasoning;
    if (parsedHeaders.headers !== undefined) advanced.headers = parsedHeaders.headers;
    if (samplingParams !== undefined) advanced.samplingParams = samplingParams;
    if (Object.keys(compat).length > 0) advanced.compat = compat;
    if (this.cacheSelect.value !== '') {
      advanced.cacheRetention = this.cacheSelect.value as 'none' | 'short' | 'long';
    }
    const editing = this.editing;
    const channel: ChannelConfig = editing === null
      ? {
          id: this.callbacks.newId(),
          name,
          baseUrl,
          modelIds,
          kind: 'user',
          unstable: false,
          supportsVision: vision,
          ...(nativeHttp ? { nativeHttp: true } : {}),
          ...advanced,
        }
      : {
          ...editing,
          name,
          baseUrl,
          modelIds,
          supportsVision: vision,
          ...(nativeHttp ? { nativeHttp: true } : {}),
          ...advanced,
        };

    /**
     * 编辑时把「用户清空了的」高级字段真的删掉。
     *
     * `{...editing, ...advanced}` 只会覆盖填了的字段 —— 用户把超时清空、
     * 把额外请求头删光，旧值还会原样留着，看起来像没保存成功。
     * 所以这里按表单当前状态，把留空的字段显式 delete 掉。
     */
    if (this.editing !== null) {
      if (!nativeHttp) delete channel.nativeHttp;
      if (timeoutMs === undefined) delete channel.timeoutMs;
      if (maxRetries === undefined) delete channel.maxRetries;
      if (contextWindow === undefined) delete channel.contextWindow;
      if (maxTokens === undefined) delete channel.maxTokens;
      if (temperature === undefined) delete channel.temperature;
      if (reasoning === undefined) delete channel.reasoning;
      if (parsedHeaders.headers === undefined) delete channel.headers;
      if (samplingParams === undefined) delete channel.samplingParams;
      if (Object.keys(compat).length === 0) delete channel.compat;
      if (this.cacheSelect.value === '') delete channel.cacheRetention;
    }

    if (editing === null) await this.callbacks.onAdd(channel);
    else await this.callbacks.onUpdate(channel);
    // 编辑时留空 Key = 不改；新增时留空 = 不设 Key（端点本就不需要 Key）
    if (key !== '') await this.setKey(channel.id, key);

    // 清空表单，但**不关面板** —— 用户可能还要再加一个或继续改
    this.stopEditing();
    this.resetForm();

    await this.refresh();
  }

}
