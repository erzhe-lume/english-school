/*
 * 离线外壳：只缓存「壳」（HTML、图标、编译产物），不碰 /api 与 /media。
 * 真题正文、答案、生词都存在本地 SQLite 里，离线打开时靠接口失败后降级：
 * 页面本身能开、能看今日计划骨架，但数据要等联网 —— 这比缓存一份会过期的
 * 作答数据安全得多（缓存了答案就等于把「服务器说了算」变成了「浏览器说了算」）。
 */
const VERSION = 'es-shell-v3'
const SHELL = [
  '/',
  '/index.html',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

// 页面里那句 `postMessage('SKIP_WAITING')` 的落点。
// install 里已经自己跳过了等待，这句现在用不上；留着是为了将来真要「等用户点刷新再切换」
// 时，不用动 service worker 本身 —— 页面那侧的开关在 src/lib/swUpdate.ts。
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting()
})

// 没有 hash 的壳文件：每次都要回源确认，但先用缓存把首屏顶住。
const REVALIDATE = new Set(['/theme-init.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg'])

const isBypass = (url) =>
  url.pathname.startsWith('/api/') ||
  url.pathname.startsWith('/media/') ||
  url.pathname.endsWith('.mp3') ||
  url.pathname.endsWith('.db')

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || isBypass(url)) return

  // 导航请求：先走网络（保证拿到新版本），断网时回退到缓存的壳。
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(VERSION).then((cache) => cache.put('/index.html', copy)).catch(() => {})
          return response
        })
        .catch(async () => {
          const cached = await caches.match('/index.html')
          return cached || new Response('离线了，联网后再打开一次。', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })
        }),
    )
    return
  }

  // 没有 hash 的文件（主题引导、manifest、图标）走 stale-while-revalidate：
  // 先用缓存保证首屏不闪，同时后台拉一次新的写回缓存。
  if (REVALIDATE.has(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {})
            }
            return response
          })
          .catch(() => cached)
        return cached || network
      }),
    )
    return
  }

  // 编译产物带 hash：缓存优先，命中即用；未命中再取网络并写入。
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone()
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {})
        }
        return response
      })
    }),
  )
})
