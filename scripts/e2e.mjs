/**
 * 前端端到端冒烟：真浏览器打开构建产物，走四条最容易「刷新就丢」的路径。
 *
 * 为什么需要它：API 测试只能证明接口对，证明不了「点了有没有反应」「刷新还在不在」。
 * 这类问题（选项没恢复、草稿没落库、批注坐标丢了、移动端横向溢出）只会在浏览器里暴露。
 *
 * 用法：
 *   npm run build          # 必须先有 dist
 *   npm run test:e2e       # 自己起隔离服务 + 临时库，跑完自己收拾
 *   npm run test:e2e -- --base http://127.0.0.1:8899   # 打已有服务
 *   npm run test:e2e -- --headed                        # 看着它跑（排查用）
 *
 * 浏览器：默认找系统 Chrome / Edge（puppeteer-core 不自带浏览器，省 200MB 下载）。
 * 也可用 E2E_BROWSER=/path/to/chrome 指定。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import puppeteer from 'puppeteer-core'

const ROOT = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const baseArg = args.includes('--base') ? args[args.indexOf('--base') + 1] : ''
const headed = args.includes('--headed')
const keep = args.includes('--keep')

const results = []
let failures = 0

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  if (ok) {
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`)
  } else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}


function findBrowser() {
  if (process.env.E2E_BROWSER && fs.existsSync(process.env.E2E_BROWSER)) return process.env.E2E_BROWSER
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
  return candidates.find((item) => fs.existsSync(item)) || ''
}

function pickPort() {
  return 9000 + Math.floor(Math.random() * 800)
}

async function waitForHealth(base, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`)
      if (res.ok) return true
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return false
}

async function bootServer() {
  if (baseArg) return { base: baseArg.replace(/\/$/, ''), stop: async () => {} }
  const port = pickPort()
  const dbPath = path.join(ROOT, `.tmp/e2e-${process.pid}.db`)
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true })
  }
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['tsx', 'server/index.ts'],
    {
      cwd: ROOT,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbPath,
        JWT_SECRET: 'e2e-secret',
        AUDIO_DIR: path.join(ROOT, 'data/audio'),
        NODE_ENV: 'production',
      },
    },
  )
  let log = ''
  child.stdout.on('data', (chunk) => {
    log += chunk.toString()
  })
  child.stderr.on('data', (chunk) => {
    log += chunk.toString()
  })
  const base = `http://127.0.0.1:${port}`
  const ready = await waitForHealth(base)
  if (!ready) {
    child.kill()
    throw new Error(`服务没起来（端口 ${port}）：\n${log.slice(-2000)}`)
  }
  return {
    base,
    stop: async () => {
      // Windows 上 spawn(shell:true) 的 pid 是 cmd，真正的 node 是孙子进程：
      // 直接 kill 会留下持锁的 sqlite 句柄，删库时报 EBUSY。
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        child.kill('SIGTERM')
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (keep) {
        console.log(`  临时库保留：${dbPath}`)
        return
      }
      for (const suffix of ['', '-wal', '-shm']) {
        const target = `${dbPath}${suffix}`
        for (let attempt = 0; attempt < 5; attempt += 1) {
          try {
            fs.rmSync(target, { force: true })
            break
          } catch {
            await new Promise((resolve) => setTimeout(resolve, 200))
          }
        }
      }
    },
  }
}

/** 按可见文字点元素（页面里很多按钮没有稳定 class）。 */
async function clickByText(page, selector, text) {
  const handles = await page.$$(selector)
  for (const handle of handles) {
    const content = await handle.evaluate((el) => (el.textContent || '').replace(/\s+/g, ''))
    if (content.includes(text.replace(/\s+/g, ''))) {
      await handle.click()
      return true
    }
  }
  return false
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function run(browser, base) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 900 })
  const consoleErrors = []
  const unauthorized = []
  const badRequests = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (/favicon|Failed to load resource.*404/i.test(text)) return
    consoleErrors.push(text)
  })
  page.on('response', (response) => {
    if (response.status() === 401) unauthorized.push(response.url().replace(base, ''))
    // 「Failed to load resource」只说状态码，不说哪个请求；记下来方便定位
    if (response.status() >= 400) {
      const request = response.request()
      badRequests.push(`${request.method()} ${response.status()} ${response.url().replace(base, '')}`)
    }
  })
  page.on('pageerror', (error) => consoleErrors.push(String(error)))

  console.log('\n[1] 首页渲染')
  await page.goto(`${base}/`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.page-header h1', { timeout: 15_000 })
  const heading = await page.$eval('.page-header h1', (el) => (el.textContent || '').trim())
  check('首页标题非空', heading.length > 0, heading)
  const quickLinks = await page.$$eval('.quick-link', (nodes) => nodes.length).catch(() => 0)
  check('首页快捷入口 ≥ 3', quickLinks >= 3, `实际 ${quickLinks}`)

  console.log('\n[2] 单词会话能进入')
  await page.goto(`${base}/words`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.page', { timeout: 15_000 })
  const started = await clickByText(page, 'a, button', '开始学新词')
  check('单词页有「开始学新词」入口', started)
  await page.waitForFunction(() => location.pathname.startsWith('/words/session'), { timeout: 15_000 })
  await page.waitForSelector('.study-head', { timeout: 15_000 })
  const wordText = await page.$eval('.study-head', (el) => (el.textContent || '').trim()).catch(() => '')
  check('会话页出现待学单词', wordText.length > 0, wordText.slice(0, 40))

  console.log('\n[3] 作答页：选项与写作草稿经刷新仍在')
  const attemptId = await page.evaluate(async () => {
    const res = await fetch('/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ paperId: 'cet6-2024-06-set-01', scope: 'full' }),
    })
    const data = await res.json()
    return data.attemptId
  })
  check('创建整卷作答', Boolean(attemptId), String(attemptId || ''))
  await page.goto(`${base}/practice/${attemptId}`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.section-tabs', { timeout: 20_000 })

  // 写作草稿：输入 → 等自动保存 → 刷新 → 回到写作小节 → 内容还在
  const hasWriting = await clickByText(page, '.section-tab', '写作')
  check('能切到写作小节', hasWriting)
  await page.waitForSelector('textarea.subjective-editor', { timeout: 15_000 })
  const draft = `E2E 草稿 ${Date.now()}`
  await page.click('textarea.subjective-editor')
  await page.type('textarea.subjective-editor', draft, { delay: 4 })
  await sleep(1600)
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.section-tabs', { timeout: 20_000 })
  await clickByText(page, '.section-tab', '写作')
  await page.waitForSelector('textarea.subjective-editor', { timeout: 15_000 })
  const restoredDraft = await page.$eval('textarea.subjective-editor', (el) => el.value)
  check('刷新后写作草稿还在', restoredDraft.includes('E2E 草稿'), `长度 ${restoredDraft.length}`)

  // 客观题：点一个选项 → 刷新 → 选中态恢复
  const switched = await clickByText(page, '.section-tab', 'Passage')
  check('能切到阅读小节', switched)
  await page.waitForSelector('.option-row', { timeout: 15_000 })
  await page.click('.option-row')
  const chosen = await page.$eval('.option-row', (el) => el.getAttribute('aria-checked'))
  check('点击后选项变为选中', chosen === 'true', `aria-checked=${chosen}`)
  await sleep(900)
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.section-tabs', { timeout: 20_000 })
  await clickByText(page, '.section-tab', 'Passage')
  await page.waitForSelector('.option-row', { timeout: 15_000 })
  const restoredPick = await page.$$eval('.option-row', (nodes) =>
    nodes.some((node) => node.getAttribute('aria-checked') === 'true'),
  )
  check('刷新后选项选中态还在', restoredPick)

  console.log('\n[4] 批注：画一笔并确认落盘')
  const penToggled = await page
    .$eval('.annotation-entry', (el) => {
      el.click()
      return true
    })
    .catch(() => false)
  check('阅读小节有批注入口', penToggled)
  if (penToggled) {
    const box = await page.$eval('.pen-area', (el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
    })
    await page.mouse.move(box.x + box.w * 0.3, box.y + box.h * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.w * 0.45, box.y + box.h * 0.4, { steps: 12 })
    await page.mouse.move(box.x + box.w * 0.6, box.y + box.h * 0.32, { steps: 12 })
    await page.mouse.up()
    await sleep(1400)
    const saved = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((key) => key.startsWith('es:annotation:'))
      let strokes = 0
      for (const key of keys) {
        try {
          const parsed = JSON.parse(localStorage.getItem(key) || '{}')
          // 存的是 { savedAt, data: { version, size, strokes } }
          const doc = parsed.data || parsed
          if (Array.isArray(doc.strokes)) strokes += doc.strokes.length
        } catch {
          /* 坏数据跳过 */
        }
      }
      return { keys: keys.length, strokes }
    })
    check('笔画写进了本地批注缓存', saved.strokes >= 1, `keys=${saved.keys} strokes=${saved.strokes}`)
  }

  console.log('\n[5] 四级内容对等：写作交卷后能看到范文，翻译能看到参考译文')
  const cet4AttemptId = await page.evaluate(async () => {
    const res = await fetch('/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: 'cet4-2024-06-set-01', scope: 'full' }),
    })
    const data = await res.json()
    return data.attemptId
  })
  check('创建四级整卷作答', Boolean(cet4AttemptId), String(cet4AttemptId || ''))
  if (cet4AttemptId) {
    await page.goto(`${base}/practice/${cet4AttemptId}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.section-tabs', { timeout: 20_000 })
    await clickByText(page, '.section-tab', '写作')
    await page.waitForSelector('.subjective-editor', { timeout: 15_000 })
    await page.click('.subjective-editor')
    await page.keyboard.type('A book I would recommend to my classmates is The Silk Roads, for it explains how trade shaped the modern world.')
    await sleep(900)
    await clickByText(page, 'button', '提交作文')
    await sleep(500)
    await clickByText(page, 'button', '确认提交')
    await sleep(1800)
    const cet4Model = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.reference-card')]
      const card = cards.find((node) => (node.textContent || '').includes('MODEL ESSAY'))
      return card ? (card.textContent || '').trim().length : 0
    })
    check('四级写作提交后出现范文卡片', cet4Model > 500, `card 字符数=${cet4Model}`)

    await clickByText(page, '.section-tab', '翻译')
    await page.waitForSelector('.subjective-editor', { timeout: 15_000 })
    await page.click('.subjective-editor')
    await page.keyboard.type('There was once a peasant who was unhappy about the slow growth of his seedlings.')
    await sleep(900)
    await clickByText(page, 'button', '提交翻译')
    await sleep(500)
    await clickByText(page, 'button', '确认提交')
    await sleep(1800)
    const cet4Reference = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.reference-card')]
      const card = cards.find((node) => (node.textContent || '').includes('REFERENCE TRANSLATION'))
      return card ? (card.textContent || '').trim().length : 0
    })
    check('四级翻译提交后出现参考译文卡片', cet4Reference > 300, `card 字符数=${cet4Reference}`)
  }

  console.log('\n[6] 移动端宽度')
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  for (const route of ['/papers', '/words', '/stats']) {
    await page.goto(`${base}${route}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.page', { timeout: 15_000 })
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      mobileNav: (() => {
        const nav = document.querySelector('.mobile-nav')
        return nav ? getComputedStyle(nav).display !== 'none' : false
      })(),
    }))
    check(`${route} 无横向溢出`, metrics.overflow <= 1, `overflow=${metrics.overflow}px`)
    check(`${route} 显示底部导航`, metrics.mobileNav)
  }

  check('运行期间无 401 请求', unauthorized.length === 0, unauthorized.slice(0, 5).join(' | '))
  check('运行期间无失败请求', badRequests.length === 0, badRequests.slice(0, 5).join(' | '))
  check('运行期间无控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  await page.close()
}

async function main() {
  const distIndex = path.join(ROOT, 'dist/index.html')
  if (!fs.existsSync(distIndex)) {
    console.error('找不到 dist/index.html，先跑 npm run build。')
    process.exit(1)
  }
  const executablePath = findBrowser()
  if (!executablePath) {
    console.error('没找到 Chrome / Edge，可用 E2E_BROWSER=路径 指定。')
    process.exit(1)
  }
  console.log(`浏览器：${executablePath}`)
  const server = await bootServer()
  console.log(`服务：${server.base}`)
  const browser = await puppeteer.launch({
    executablePath,
    headless: !headed,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1280, height: 900 },
  })
  try {
    await run(browser, server.base)
  } catch (error) {
    failures += 1
    console.error('\nE2E 中断：', error instanceof Error ? error.message : error)
  } finally {
    await browser.close()
    await server.stop()
  }
  const total = results.length
  console.log(`\n端到端：${total - failures}/${total} 通过`)
  if (failures) {
    console.log('失败项：')
    for (const item of results.filter((entry) => !entry.ok)) {
      console.log(` - ${item.name}${item.detail ? `：${item.detail}` : ''}`)
    }
    process.exit(1)
  }
}

await main()

