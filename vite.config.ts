import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * 只有经 nginx 以 https 反代访问 dev server 时才需要覆盖 HMR 的协议与端口；
 * 本地直接 http://ip:5180 访问时保持 undefined，交给 Vite 自己推断。
 *
 * 服务器上：VITE_HMR_PROTOCOL=wss VITE_HMR_PORT=443 npm run dev
 */
function hmrOverride() {
  const protocol = process.env.VITE_HMR_PROTOCOL
  if (!protocol) return undefined
  return {
    protocol: protocol as 'ws' | 'wss',
    clientPort: Number(process.env.VITE_HMR_PORT || 443),
  }
}

export default defineConfig({
  plugins: [react()],
  // 服务端的 .env 里有 NODE_ENV=development，Vite 会当真，把生产构建做成开发版：
  // React 走 jsxDEV、体积翻倍，`import.meta.env.PROD` 还会是 false。客户端不需要这份配置。
  envDir: false,
  build: {
    rollupOptions: {
      output: {
        // 框架三件套一年也动不了一次，单独成块：改业务代码时它们的 hash 不变，
        // 老用户重复访问只重新下载业务块。
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react'
          if (/[\\/]node_modules[\\/](react-router|react-router-dom|@remix-run)[\\/]/.test(id)) return 'router'
          return 'vendor'
        },
      },
    },
  },
  server: {
    // 远程开发（服务器上跑 dev，浏览器在外面看）：监听所有网卡，
    // 且允许 nginx 用任意域名反代。
    host: true,
    port: 5180,
    allowedHosts: true,
    // 反代到 https 时，HMR 的 websocket 必须走 wss + 443，否则浏览器连不上热更新。
    hmr: hmrOverride(),
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 5180,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
})
