import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * 每次换页给内容套一层「淡入 + 轻微上浮」。
 *
 * 为什么不用 View Transitions：`document.startViewTransition` 要求回调里同步完成 DOM 更新，
 * 而这里的路由是 React 并发渲染 + 懒加载 chunk，旧页在快照时还没被替换掉 —— 效果要么不生效，
 * 要么拍到骨架屏。用 key 重挂载 + CSS 动画的代价几乎为零，各浏览器表现一致。
 *
 * 卡片依次浮起（主页面那种「一屏东西同时亮出来」→「一层层落位」）由 CSS 的
 * `.route-view .rise-in` 负责，这里不掺和布局，免得和三个工作区抢样式。
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <div className="route-view" key={pathname}>
      {children}
    </div>
  )
}
