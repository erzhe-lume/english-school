/**
 * 契约门禁：把「写在注释里、实现却没接」的那类漏洞钉死在 CI 里。
 *
 * 目前守两条：
 * 1. `src/api.ts` 里所有 /import、/export 请求必须显式带 `timeoutMs`（默认 15 秒
 *    对 10 MB 备份是必然超时；超时后浏览器会重试，而服务端事务照跑）。
 * 2. `src/lib/useAsync.ts` 的 load 不许声明参数 —— 声明了却没人传，就是死代码。
 */
import fs from 'node:fs'

const problems = []

// ---------- 1. 长请求必须带 timeoutMs ----------
const apiPath = 'src/api.ts'
const api = fs.readFileSync(apiPath, 'utf8')
const longRequest = /request<[^>]*>\(\s*[`'"]([^`'"]*(?:import|export)[^`'"]*)[`'"]/g
let match
while ((match = longRequest.exec(api)) !== null) {
  const end = api.indexOf('request<', match.index) + match[0].length
  const tail = api.slice(end, end + 420)
  const close = tail.search(/\)\s*,?\s*\n/)
  const call = close === -1 ? tail : tail.slice(0, close + 1)
  if (!call.includes('timeoutMs')) {
    const line = api.slice(0, match.index).split('\n').length
    problems.push(`${apiPath}:${line} 的 ${match[1]} 没传 timeoutMs（默认 15 秒，长导入必然超时）`)
  }
}

// ---------- 2. useAsync 不许有「没人接」的参数 ----------
const useAsyncPath = 'src/lib/useAsync.ts'
const useAsync = fs.readFileSync(useAsyncPath, 'utf8')
const signature = useAsync.match(/export function useAsync<T>\(([^)]*)\)/)
if (signature && /\w+\s*:\s*\(.*\)\s*=>/.test(signature[1])) {
  const loadParam = signature[1].split(',')[0]
  if (!/=>\s*Promise<T>/.test(loadParam) || /\w+\s*:\s*\w+/.test(loadParam.replace(/=>\s*Promise<T>/, ''))) {
    problems.push(`${useAsyncPath} 的 load 声明了参数；调用点没人传它，就别让签名说谎`)
  }
}

if (problems.length) {
  console.error('✗ 契约检查未通过：')
  for (const problem of problems) console.error(`    ${problem}`)
  process.exit(1)
}
console.log('✓ 契约检查通过（长请求带 timeoutMs、useAsync 无死参数）')
