/**
 * 菜单按钮 + AI 对话按钮（状态条上那两个）—— 从 menuUi 分出来的纯绑定。
 *
 * 菜单是 <dialog>，AI 对话是面板；两个按钮都在状态条上，
 * 但和「菜单里那五个入口」不是一个东西，所以单独一个模块。
 */

import type { AppElements } from './elements';

export function bindTopBarButtons(
  el: Pick<AppElements, 'menuDialog' | 'openMenuBtn' | 'closeMenuBtn' | 'openTranscriptBtn'>,
  transcriptPanel: { open: () => void } | null,
): void {
  el.openMenuBtn.addEventListener('click', () => {
    if (!el.menuDialog.open) el.menuDialog.showModal();
  });
  el.closeMenuBtn.addEventListener('click', () => {
    el.menuDialog.close();
  });
  el.openTranscriptBtn.addEventListener('click', () => {
    transcriptPanel?.open();
  });
}
