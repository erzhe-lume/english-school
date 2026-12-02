/**
 * Service Worker 换版提示。
 *
 * sw.js 装完就 skipWaiting + clients.claim，所以新壳会立刻接管缓存 —— 但**已经打开**的这个
 * 页面仍在跑旧的 JS 与（打进 CSS 的）旧样式。用户不手动刷新，就一直在「老页面 + 新资源」
 * 的组合里点来点去，表现成「说是更新了，可我没看到变化」。
 *
 * 这里只做一件事：盯住 controllerchange，一旦控制权从旧 SW 换到新 SW，就把「刷新一次」
 * 推给订阅者。注册本身也放在这里，main.tsx 只留一句 startSwUpdateWatch()。
 */

type Listener = () => void

const listeners = new Set<Listener>()
let watching = false
let pending = false
// 页面加载时就已有 controller → 这是「老页面」，之后任何一次 controllerchange 都是换版。
// 反过来（首访，controller 还是 null）第一次接管只代表安装完成，不该弹提示。
let expectFirstClaim = false

function markPending(): void {
  if (pending) return
  pending = true
  for (const listener of listeners) listener()
}

/**
 * 开始监听换版。幂等，重复调用无副作用。
 *
 * 只在生产构建里注册 SW：开发时它会把 vite 的模块请求也缓存起来，
 * 改一行代码刷新还看旧版本，排查半天。
 */
export function startSwUpdateWatch(): void {
  if (watching) return
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  watching = true
  if (!import.meta.env.PROD) return

  expectFirstClaim = !navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (expectFirstClaim) {
      expectFirstClaim = false
      return
    }
    markPending()
  })

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // 万一将来 sw.js 不再自己 skipWaiting，停在 waiting 里的新版本同样要提示。
        if (registration.waiting && navigator.serviceWorker.controller) markPending()
      })
      .catch(() => {
        /* 注册失败不影响使用，浏览器在 http 下会直接禁止 */
      })
  })
}

/** 订阅换版事件；进来时已经发生过一次也会立刻回调。返回退订函数。 */
export function onSwUpdate(listener: Listener): () => void {
  listeners.add(listener)
  if (pending) listener()
  return () => {
    listeners.delete(listener)
  }
}

/** 用户在提示条上点了「刷新」。 */
export function applySwUpdate(): void {
  window.location.reload()
}
