#!/usr/bin/env node
/**
 * `npm run dev` 的守卫：启动前先看 5180 / 8787 有没有被占。
 *
 * 为什么需要它：dev 的 `tsx watch` 会在父进程被杀之后继续活着，占着 8787。
 * 下一次 `npm run dev` 里 vite 会「聪明地」换到 5181 继续起，而 api 端
 * 打印「端口 8787 已被占用」后退出 —— 页面照样能打开，但每个接口都打到
 * 那个没人管的旧进程上。旧进程如果被卡住（我们遇到过一次：每请求 1.1 秒），
 * 表现就是「进任何一个模块都要等一会儿」，而终端里看起来一切正常。
 *
 * 所以宁可在这里失败，也不要起一个半死的环境。
 */
import net from 'node:net'

const PORTS = [
  { port: 5180, what: 'web (vite)' },
  { port: 8787, what: 'api (tsx)' },
]

function probe(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (busy) => {
      socket.destroy()
      resolve(busy)
    }
    socket.setTimeout(800)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

const busy = []
for (const { port, what } of PORTS) {
  if (await probe(port)) busy.push({ port, what })
}

if (!busy.length) process.exit(0)

console.error('')
console.error('  端口被占了，这次 dev 不会起：')
for (const { port, what } of busy) console.error(`    • ${port}  ${what}`)
console.error('')
console.error('  多半是上次 dev 的 tsx watch 还活着。先看一眼是谁：')
console.error('    Get-NetTCPConnection -State Listen -LocalPort 5180,8787 | Select-Object LocalPort,OwningProcess')
console.error('    Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Where-Object { $_.CommandLine -like \'*English*\' } | Select-Object ProcessId,CommandLine')
console.error('')
console.error('  确认是旧的那一棵树后再清掉（只杀 *English* 里的 node，别动 dsh 自己的）：')
console.error('    Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Where-Object { $_.CommandLine -like \'*English*\' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }')
console.error('')
process.exit(1)
