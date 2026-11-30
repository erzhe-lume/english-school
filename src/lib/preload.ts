/**
 * 首屏空闲后把其余路由的 chunk 先拉下来。
 *
 * 之前每次第一次进某个页面都会先看到骨架屏、再被真正内容顶掉 —— 用户说的「切换页面不流畅」
 * 有一半是这一下闪。chunk 都很小（最大的是作答页 78 kB），空闲时按顺序拉完不影响首屏，
 * 之后换页就是纯 DOM 更新 + CSS 动画。
 *
 * 用 `requestIdleCallback` 而不是 `setTimeout`：主线程忙的时候浏览器自己会推迟。
 */
/** 与 App.tsx 里的 lazy() 指向同一批模块，Vite 会复用同一个 chunk，不会重复下载。 */
const ROUTE_IMPORTS: Array<() => Promise<unknown>> = [
  () => import('../pages/WordsPage'),
  () => import('../pages/PapersPage'),
  () => import('../pages/PaperPage'),
  () => import('../pages/NotebookPage'),
  () => import('../pages/StatsPage'),
  () => import('../pages/SettingsPage'),
  () => import('../pages/DictionaryPage'),
  () => import('../pages/MistakesPage'),
  () => import('../pages/WordBookPage'),
  () => import('../pages/ResultPage'),
  () => import('../pages/WordSessionPage'),
  () => import('../pages/DrillPage'),
  () => import('../pages/PracticePage'),
  () => import('../pages/LoginPage'),
]

export function preloadRoutes(): void {
  if (typeof window === 'undefined') return
  // 按顺序错开 90ms 陆续拉：一次全发会和首屏的数据请求抢带宽；只靠 requestIdleCallback
  // 串起来又太慢（每次都等下一个空闲帧，实测四秒都轮不到第二第三个 chunk）。
  ROUTE_IMPORTS.forEach((load, index) => {
    window.setTimeout(() => {
      void load().catch(() => {
        /* 预加载失败无所谓：真进那个页面时 lazy() 会再试一次 */
      })
    }, 90 * index)
  })
}
