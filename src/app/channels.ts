/**
 * 模型渠道 —— 注册表、下拉框、当前选择
 *
 * 从 main.ts 拆出来。关心的只有一件事：
 * 「现在有哪些渠道可选、用户选的是哪个、对应哪个 Model 对象」。
 */

import type { Api, Model } from '@earendil-works/pi-ai';

import type { ChannelRegistry } from '../ai/channels';
import type { StoreCredentialStore } from '../ai/credentials';
import { allChannels, buildRegistry, loadChannels } from '../ai/channels';
import type { DemoChannel } from '../ai/demoChannel';
import type { AppState } from './state';
import type { AppElements } from './elements';

export const DEMO_CHANNEL_ID = 'demo';

/**
 * 只有开发模式才注册演示渠道。
 *
 * ⚠️ 这里**必须用 `import.meta.env.MODE`，不能用 `DEV` / `PROD`**。
 *
 * 踩过的坑（实测）：这个 Vite 版本里，`vite build` 出来的包里
 *   MODE = 'production'，但 DEV = true、PROD = false
 * —— 也就是 DEV/PROD 跟着 **NODE_ENV** 走，而不是跟着 mode 走。
 * 用 DEV 判断的后果：演示渠道（连同一个测试用的假模型库）会**被打进生产包**，
 * 而且每次启动都会真的去加载它。用 MODE 判断才可靠。
 */
export const IS_DEV_BUILD = import.meta.env.MODE !== 'production';

export interface AppChannels {
  credentials: StoreCredentialStore | null;
  registry: ChannelRegistry | null;
  demo: DemoChannel | null;
  /** 重新读渠道配置、重建注册表、刷新下拉框 */
  refreshRegistry: () => Promise<void>;
  /** 下拉框里的选项（引导流程要用它判断「是不是一个渠道都没有」） */
  channelOptions: () => { value: string; label: string }[];
  /** 当前应该用哪个模型 */
  activeModel: () => Model<Api> | null;
  /** 是不是开发构建（HUD 默认显隐用） */
  isDevBuild: () => boolean;
}

export function createChannels(
  state: AppState,
  el: Pick<AppElements, 'channelSelect'>,
  updateSendEnabled: () => void,
): AppChannels {
  async function refreshRegistry(): Promise<void> {
    if (state.store === null || state.credentials === null) return;

    state.userChannels = await loadChannels(state.store);
    state.registry = buildRegistry(allChannels(state.userChannels), state.credentials);

    if (IS_DEV_BUILD) {
      const mod = await import('../ai/demoChannel');
      state.demo = mod.createDemoChannel();
      state.registry.models.setProvider(state.demo.provider);
    }

    renderChannelSelect();
  }

  function channelOptions(): { value: string; label: string }[] {
    const options: { value: string; label: string }[] = [];

    if (state.demo !== null) {
      const model = state.demo.getModel();
      options.push({
        value: `${DEMO_CHANNEL_ID}::${model?.id ?? 'demo'}`,
        // 手机竖屏下拉里标签别写太长（详细说明在设置面板里）
        label: '本地演示（不用 Key）',
      });
    }

    for (const channel of allChannels(state.userChannels)) {
      for (const modelId of channel.modelIds) {
        const suffix = channel.unstable ? '（可能不稳定）' : '';
        options.push({ value: `${channel.id}::${modelId}`, label: `${channel.name} · ${modelId}${suffix}` });
      }
    }

    return options;
  }

  function renderChannelSelect(): void {
    const options = channelOptions();
    el.channelSelect.replaceChildren();

    if (options.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '还没有可用渠道 —— 点右边 ⚙️ 添加';
      el.channelSelect.append(opt);
      state.activeChannelId = '';
      state.activeModelId = '';
      updateSendEnabled();
      return;
    }

    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      el.channelSelect.append(opt);
    }

    // 尽量保持当前选择
    const wanted = `${state.activeChannelId}::${state.activeModelId}`;
    const keep = options.some((o) => o.value === wanted) ? wanted : (options[0]?.value ?? '');
    el.channelSelect.value = keep;
    applyChannelSelection(keep);
  }

  function applyChannelSelection(value: string): void {
    const [channelId = '', modelId = ''] = value.split('::');
    state.activeChannelId = channelId;
    state.activeModelId = modelId;
    updateSendEnabled();
  }

  /** 当前应该用哪个模型 */
  function activeModel(): Model<Api> | null {
    if (state.activeChannelId === '') return null;
    if (state.activeChannelId === DEMO_CHANNEL_ID) return state.demo?.getModel() ?? null;
    return state.registry?.getModel(state.activeChannelId, state.activeModelId) ?? null;
  }

  el.channelSelect.addEventListener('change', () => {
    applyChannelSelection(el.channelSelect.value);
  });

  return {
    credentials: null,
    registry: null,
    demo: null,
    refreshRegistry,
    channelOptions,
    activeModel,
    isDevBuild: () => IS_DEV_BUILD,
  };
}
