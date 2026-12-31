/**
 * 菜单 / 面板入口 / 渠道设置面板 / 首次使用引导
 *
 * 从 main.ts 拆出来。状态条左边 ⚙ 是菜单（渠道 / 记录 / 数据 / 资料 / 板），
 * 右边 💬 是 AI 对话 —— 工具栏只留写字要用的东西，配置全收进这里。
 */

import { SettingsPanel } from '../ui/settingsPanel';
import { saveChannels } from '../ai/channels';
import { makeId } from '../store/types';
import type { AppState } from './state';
import type { AppElements } from './elements';
import type { AppChannels } from './channels';
import type { StatusBarFull as StatusBar } from './statusBar';

/** 已经给用户提示过「要配渠道」了吗 */
const ONBOARDED_KEY = 'channelOnboardingShown';

export interface AppMenu {
  settingsPanel: SettingsPanel | null;
  /** 菜单里的入口：点了先把菜单关掉，再开对应的面板 */
  fromMenu: (open: () => void) => void;
  /** 首次使用引导：一个渠道都没有时，把用户送到渠道设置面板前 */
  guideChannelSetup: () => Promise<void>;
  /** 打开菜单里的五个面板（面板对象由 boot 建好后传进来） */
  bindEntries: (panels: {
    history: { open: () => Promise<void> } | null;
    data: { open: () => Promise<void> } | null;
    materials: { open: () => Promise<void> } | null;
    boards: { open: () => Promise<void> } | null;
  }) => void;
}

export function createMenuUi(
  state: AppState,
  el: AppElements,
  channels: AppChannels,
  status: StatusBar,
): AppMenu {
  function makeSettingsPanel(): SettingsPanel {
    return new SettingsPanel(
      {
        onOpen: async () => state.userChannels,
        newId: () => makeId('ch'),
        onAdd: async (channel) => {
          if (state.store === null) return;
          state.userChannels = [...state.userChannels, channel];
          await saveChannels(state.store, state.userChannels);
          await channels.refreshRegistry();
        },
        onUpdate: async (channel) => {
          if (state.store === null) return;
          state.userChannels = state.userChannels.map((c) =>
            c.id === channel.id ? channel : c,
          );
          await saveChannels(state.store, state.userChannels);
          await channels.refreshRegistry();
        },
        onRemove: async (channelId) => {
          if (state.store === null || state.credentials === null) return;
          state.userChannels = state.userChannels.filter((c) => c.id !== channelId);
          await saveChannels(state.store, state.userChannels);
          await state.credentials.delete(channelId);
          await channels.refreshRegistry();
        },
      },
      async (channelId, key) => {
        await state.credentials?.setApiKey(channelId, key);
      },
    );
  }

  const settingsPanel = makeSettingsPanel();

  /** 菜单里的入口：点了先把菜单关掉，再开对应的面板 */
  function fromMenu(open: () => void): void {
    if (el.menuDialog.open === true) el.menuDialog.close();
    open();
  }

  /**
   * 首次使用引导：一个渠道都没有时，把用户送到渠道设置面板前。
   *
   * ## 为什么这个必须做
   *
   * 生产构建里**一个内置渠道都没有**（演示渠道只在开发模式注册）。
   * 于是新装的应用：发送按钮是灰的、AI 完全不工作，而用户完全不知道为什么 ——
   * 这正是"装上去打不开、不知道从哪开始"的那类第一印象。
   *
   * 只提示一次，之后不再打扰（用户可能就是想先配好再说，或者根本不打算配）。
   */
  async function guideChannelSetup(): Promise<void> {
    const theStore = state.store;
    if (theStore === null) return;
    if (channels.channelOptions().length > 0) return;

    const alreadyShown = await theStore.getMeta<boolean>(ONBOARDED_KEY);
    if (alreadyShown === true) {
      status.setStatus('还没有可用的模型渠道 —— 点「⚙️ 渠道」配一个，AI 才能写板');
      return;
    }
    await theStore.setMeta(ONBOARDED_KEY, true);

    status.setStatus('先配一个模型渠道 —— 不然 AI 没法写板。白板、手写、资料这些照常用。');
    await settingsPanel.open();
  }

  return {
    settingsPanel,
    fromMenu,
    guideChannelSetup,
    bindEntries: (panels) => {
      el.openSettingsBtn.addEventListener('click', () => {
        void fromMenu(() => void settingsPanel.open());
      });
      el.openHistoryBtn.addEventListener('click', () => {
        void fromMenu(() => void panels.history?.open());
      });
      el.openDataBtn.addEventListener('click', () => {
        void fromMenu(() => void panels.data?.open());
      });
      el.openMaterialsBtn.addEventListener('click', () => {
        void fromMenu(() => void panels.materials?.open());
      });
      el.openBoardsBtn.addEventListener('click', () => {
        void fromMenu(() => void panels.boards?.open());
      });
    },
  };
}
