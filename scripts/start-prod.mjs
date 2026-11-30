// 生产启动器：`npm run start:prod`。
// 先跑预检，过了再用 tsx 直接跑 TypeScript 入口（进程就是 node，systemd 的 SIGTERM 能被优雅关闭接住）。
import { spawn } from 'node:child_process'
import path from 'node:path'

if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production'

const root = process.cwd()
const preflight = spawn(process.execPath, [path.join(root, 'scripts/preflight.mjs')], {
  stdio: 'inherit',
  env: process.env,
})

preflight.on('exit', (code) => {
  if (code !== 0) {
    console.error('\n预检未通过，不启动服务。修完再跑一次（或 npm run deploy:check 单独看）。')
    process.exit(code ?? 1)
  }

  const child = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'server/index.ts')], {
    stdio: 'inherit',
    env: process.env,
  })

  // 关键：把 systemd/终端的信号转发给真正干活的进程，否则会硬杀、WAL 不收尾。
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => child.kill(sig))
  }
  child.on('exit', (c, signal) => {
    if (signal) console.log(`服务被信号 ${signal} 终止`)
    process.exit(c ?? 0)
  })
})
