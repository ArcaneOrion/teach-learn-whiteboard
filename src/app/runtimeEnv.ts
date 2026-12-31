/**
 * 运行环境判定 + 工具状态描述
 *
 * 从 main.ts 拆出来。两件小事，但都有踩坑记录，值得单独放：
 *   · runtime() —— 报错时该不该提「跨域」
 *   · describeTool() —— 状态条上「它正在干什么」
 */

import { TOOL_ASK_USER, TOOL_BOARD_WRITE, TOOL_SEARCH_MATERIALS } from '../ai/tools';

/**
 * 报错时该不该提「跨域」？
 *
 * ⚠️ 这里踩过一个坑。原来写的是：
 *
 *     return 'Capacitor' in window ? 'app' : 'browser';
 *
 * 想法是「App 里走原生网络，不存在跨域」。**这个前提是错的**：
 * Capacitor 的 App 就是一个 WebView（origin 是 `https://localhost`），
 * 页面里发的请求照样受跨域检查 —— 我们并没有开 CapacitorHttp。
 *
 * 代价很具体：真机上接 ModelScope 时，报错落在 'app' 分支，
 * 只说「渠道连不上（地址不对）」，而真正的原因（跨域被拒）一个字都没提 ——
 * 把人往「去改一个本来就对的地址」的方向带。
 *
 * 所以判断依据要改成**请求是怎么发出去的**，而不是「在哪跑」。
 * 现在两条路都是网页 fetch，所以恒为 'browser'。
 * 将来真开了原生 HTTP，改这一处即可。
 */
export function runtime(): 'browser' | 'app' {
  return 'browser';
}

/**
 * 状态条上「它正在干什么」那句话。
 *
 * ⚠️ 别写成「是 board_write 就说写板、否则说出选项」那种二分 ——
 * 加了 search_materials 之后，查资料会被说成"正在出选项"。
 * 每加一个工具就得回来补一句，所以这里的 default 分支要有意义
 * （宁可显示工具名，也不要显示一句错的）。
 */
export function describeTool(name: string): string {
  switch (name) {
    case TOOL_BOARD_WRITE:
      return '正在写板…';
    case TOOL_ASK_USER:
      return '正在出选项…';
    case TOOL_SEARCH_MATERIALS:
      return '正在查你的资料…';
    default:
      return `正在用 ${name}…`;
  }
}
