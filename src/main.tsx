import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { AuthProvider } from './auth'
import { preloadRoutes } from './lib/preload'
import { applyReadingScale, readReadingScale } from './lib/readingScale'
import { ToastProvider } from './toast'
import './styles.css'
import './styles-practice.css'
import './styles-tablet.css'
import './styles-phone.css'
import './styles-landing.css'
import './theme.css'

// 首屏之前先把上次选的字号挂到 <html> 上，避免刷新时正文先按默认档渲染再跳一下。
applyReadingScale(readReadingScale())

// 只在生产构建里注册 Service Worker：开发时它会把 vite 的模块请求也缓存起来，
// 改一行代码刷新还看旧版本，排查半天。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* 注册失败不影响使用，浏览器可能在 http 下直接禁止 */
    })
  })
}

preloadRoutes()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter future={{ v7_startTransition: true }}>
      {/* v7_startTransition：换页的状态更新走 React 的 transition。chunk 还没到时 React
          继续显示旧页面，而不是先闪一下 Suspense 占位再切 —— 这是「换页不像抖一下」的关键。 */}
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
