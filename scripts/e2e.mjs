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
let skipped = 0

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  if (ok) {
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`)
  } else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

/** 没跑成（例如环境不满足），单独记为跳过，不算通过。 */
function note(name, detail) {
  skipped += 1
  console.log(`  skip ${name} — ${detail}`)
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
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ]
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
  if (baseArg) return { base: baseArg.replace(/\/$/, ''), dbPath: '', stop: async () => {} }
  const port = pickPort()
  const dbPath = path.join(ROOT, `.tmp/e2e-${process.pid}.db`)
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true })
  }
  const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsx', 'server/index.ts'], {
    cwd: ROOT,
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbPath,
      JWT_SECRET: 'e2e-secret-0123456789abcdef0123456',
      AUDIO_DIR: path.join(ROOT, 'data/audio'),
      // e2e 一轮建十几个游客；生产默认 5 次/小时会中途 429。
      GUEST_RATE_LIMIT_MAX: '200',
      NODE_ENV: 'production',
    },
  })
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
    dbPath,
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

async function run(browser, base, dbPath) {
  const page = await browser.newPage()
  // 开始页只在「第一次打开」时出现；用例每次都连新 context，所以先标成已进过。
  await page.evaluateOnNewDocument(() => {
    try {
      localStorage.setItem('es:entered', '1')
    } catch {
      /* 隐私模式下写不进就算了 */
    }
  })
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
  await page.goto(`${base}/today`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.page-header h1', { timeout: 15_000 })
  const heading = await page.$eval('.page-header h1', (el) => (el.textContent || '').trim())
  check('首页标题非空', heading.length > 0, heading)
  // 首页已经收掉了那排快捷入口（导航里都有），改为验收现在的三段结构：
  // 今日计划 + 继续上次、7 天趋势卡，并且四象限移到了统计页。
  const homeShape = await page.evaluate(() => ({
    grid: document.querySelectorAll('.today-grid .card').length,
    chart: Boolean(document.querySelector('.today-chart')),
    quadrant: Boolean(document.querySelector('.confidence-card')),
    onboarding: Boolean(document.querySelector('.onboarding-card')),
  }))
  check('首页有今日计划与继续上次', homeShape.grid >= 2, String(homeShape.grid))
  check('首页保留 7 天趋势', homeShape.chart)
  check('首页不再放四象限', !homeShape.quadrant)

  // 导航顺序：真题排在单词前面（用户要求「先做真题，再背单词」）
  const navOrder = await page.$$eval('.desktop-nav a', (nodes) => nodes.map((el) => (el.textContent || '').trim()))
  const papersAt = navOrder.indexOf('真题')
  const wordsAt = navOrder.indexOf('单词')
  check('导航里真题排在单词前', papersAt >= 0 && wordsAt > papersAt, navOrder.join(' → '))

  // 我的：四张入口卡 + 账号卡；旧址 /settings 重定向过来
  await page.goto(`${base}/me`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.me-links', { timeout: 15_000 })
  const meShape = await page.evaluate(() => ({
    links: document.querySelectorAll('.me-link').length,
    donate: Boolean(document.querySelector('.landing-donate .donate-qr')),
    title: (document.querySelector('.page-header h1')?.textContent || '').trim(),
  }))
  check('我的页有四张入口卡', meShape.links === 4, String(meShape.links))
  check('我的页不再放赞赏码', meShape.donate === false)
  const rowCount = await page.$$eval('.me-row', (nodes) => nodes.length)
  check('我的页设置改成行式（≥5 行）', rowCount >= 5, String(rowCount))
  check('我的页标题是「我的」', meShape.title === '我的', meShape.title)

  await page.goto(`${base}/settings`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.me-links', { timeout: 15_000 })
  check('/settings 重定向到 /me', page.url().endsWith('/me'), page.url())

  // 开始页：只拦第一次；这个用例里已预置 es:entered，所以直接打开 /welcome 看版式
  await page.goto(`${base}/welcome`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.landing', { timeout: 15_000 })
  const landing = await page.evaluate(() => ({
    h1: (document.querySelector('.landing h1')?.textContent || '').replace(/\s+/g, ''),
    brand: (document.querySelector('.landing-brand')?.textContent || '').replace(/\s+/g, ''),
    ctas: document.querySelectorAll('.landing-cta').length,
    note: (document.querySelector('.landing-note')?.textContent || '').trim(),
    nav: document.querySelectorAll('.mobile-nav, .side-nav').length,
  }))
  check(
    '开始页站名与标语在',
    landing.brand.includes('过线') && landing.h1.includes('所谓过线'),
    `${landing.brand} / ${landing.h1.slice(0, 20)}`,
  )
  check('开始页两个入口', landing.ctas === 2, String(landing.ctas))
  check('开始页不带应用外框', landing.nav === 0, String(landing.nav))
  check('开始页考试注释在', landing.note.includes('再通往世界'), landing.note.slice(0, 40))
  check('开始页不放题库数字', !/道题|套真题/.test(await page.$eval('.landing', (el) => el.textContent || '')))

  console.log('\n[2] 单词会话能进入')
  await page.goto(`${base}/words`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.page', { timeout: 15_000 })
  const started = await clickByText(page, 'a, button', '开始学新词')
  check('单词页有「开始学新词」入口', started)
  await page.waitForFunction(() => location.pathname.startsWith('/words/session'), { timeout: 15_000 })
  await page.waitForSelector('.study-head', { timeout: 15_000 })
  const wordText = await page.$eval('.study-head', (el) => (el.textContent || '').trim()).catch(() => '')
  check('会话页出现待学单词', wordText.length > 0, wordText.slice(0, 40))

  console.log('\n[2b] 题库：卡片 / 行视图可切换且记住选择')
  await page.goto(`${base}/papers?scope=reading`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.papers-panel', { timeout: 20_000 })
  const cardCount = await page.$$eval('.paper-card', (nodes) => nodes.length).catch(() => 0)
  check('默认卡片视图有卡片', cardCount > 0, `卡片 ${cardCount}`)
  const rowSwitch = await clickByText(page, '.view-switch-btn', '行视图')
  check('能切到行视图', rowSwitch)
  await page.waitForSelector('.paper-row', { timeout: 10_000 })
  const rowInfo = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.paper-row')]
    const first = rows[0]
    return {
      count: rows.length,
      height: first ? Math.round(first.getBoundingClientRect().height) : 0,
      hasScore: rows.some((row) => Boolean(row.querySelector('.paper-row-stat'))),
    }
  })
  check('行视图渲染出卷面行', rowInfo.count > 0, `行 ${rowInfo.count}`)
  check('行高比卡片紧凑', rowInfo.height > 0 && rowInfo.height < 120, `行高 ${rowInfo.height}px`)
  check('每行带上次成绩栏', rowInfo.hasScore)
  // 切视图会把列表节点换掉，动效观察器若不跟着重扫，新列表会停在 opacity:0，
  // 行就在 DOM 里但一眼看不见 —— 这里直接量「肉眼可见」（等淡入结束再量）。
  const settled = (selector) =>
    page
      .waitForFunction(
        (sel) => {
          const node = document.querySelector(sel)
          return Boolean(node) && node.classList.contains('is-in') && getComputedStyle(node).opacity === '1'
        },
        { timeout: 6_000 },
        selector,
      )
      .then(() => true)
      .catch(() => false)
  const rowVisible = await settled('.paper-rows')
  check('切到行视图后列表真的看得见', rowVisible, rowVisible ? 'opacity 1' : '仍是半透明或没有 is-in')
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.papers-panel', { timeout: 20_000 })
  const persistedRows = await page.$$eval('.paper-row', (nodes) => nodes.length).catch(() => 0)
  check('刷新后仍是行视图', persistedRows > 0, `行 ${persistedRows}`)
  await clickByText(page, '.view-switch-btn', '卡片')
  await page.waitForSelector('.paper-grid', { timeout: 10_000 })
  const cardVisible = await settled('.paper-grid')
  check('切回卡片后列表真的看得见', cardVisible, cardVisible ? 'opacity 1' : '仍是半透明或没有 is-in')
  await new Promise((resolve) => setTimeout(resolve, 200))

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
  await page.click('.option-row .option-letter')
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
    await page.keyboard.type(
      'A book I would recommend to my classmates is The Silk Roads, for it explains how trade shaped the modern world.',
    )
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
    await page.keyboard.type(
      'There was once a peasant who was unhappy about the slow growth of his seedlings.',
    )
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

  console.log('\n[5c] 阅读：选项可查词、可选看逐词词义、段译只在提交后')
  const readingAttemptId = await page.evaluate(async () => {
    const res = await fetch('/api/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: 'cet6-2024-06-set-01', scope: 'reading' }),
    })
    const data = await res.json()
    return data.attemptId
  })
  check('创建阅读作答', Boolean(readingAttemptId), String(readingAttemptId || ''))
  if (readingAttemptId) {
    await page.goto(`${base}/practice/${readingAttemptId}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.section-tabs', { timeout: 20_000 })
    const readingTabs = await page.$$('.section-tab')
    await readingTabs[readingTabs.length - 2].click()
    await page.waitForSelector('.option-row', { timeout: 15_000 })
    const preState = await page.evaluate(() => ({
      words: document.querySelectorAll('.option-text .word-token').length,
      glossButtons: document.querySelectorAll('.option-gloss-toggle').length,
      zh: document.querySelectorAll('.paragraph-translation').length,
      note: document.querySelector('.passage-head-tools .micro-note')?.textContent?.trim() || '',
    }))
    check('选项里的英文单词都是可点目标', preState.words > 0, `word-token=${preState.words}`)
    check('每个选项都有「词义」按钮', preState.glossButtons > 0, `gloss=${preState.glossButtons}`)
    check('未提交时不渲染段落译文', preState.zh === 0, `zh 块=${preState.zh}`)
    check('未提交时提示「提交本节后才能看段译」', preState.note.includes('提交本节后'), preState.note)

    await page.click('.option-text .word-token')
    await page.waitForSelector('.lookup-panel', { timeout: 10_000 })
    const lookupText = await page.evaluate(() =>
      (document.querySelector('.lookup-panel')?.textContent || '').trim(),
    )
    check('点选项里的单词弹出查词卡', lookupText.length > 10, `文本长度=${lookupText.length}`)
    const stillUnpicked = await page.$$eval('.option-row', (nodes) =>
      nodes.every((node) => node.getAttribute('aria-checked') !== 'true'),
    )
    check('点单词只查词、不会误选这个选项', stillUnpicked)
    await page.keyboard.press('Escape')
    await sleep(300)

    await page.click('.option-gloss-toggle')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.option-gloss-list li').length > 0 ||
        document.querySelector('.option-gloss-hint.error'),
      { timeout: 10_000 },
    )
    const glossCount = await page.evaluate(() => document.querySelectorAll('.option-gloss-list li').length)
    check('「词义」列出逐词中文', glossCount > 0, `词条=${glossCount}`)

    await clickByText(page, 'button', '提交本节')
    await sleep(500)
    await clickByText(page, 'button', '确认提交')
    await sleep(2000)
    const postState = await page.evaluate(() => ({
      zh: document.querySelectorAll('.paragraph-translation').length,
      toggle: document.querySelector('.passage-head-tools .btn')?.textContent?.trim() || '',
    }))
    check('提交后段落译文自动出现', postState.zh > 0, `zh 块=${postState.zh}`)
    check('提交后出现段译开关', postState.toggle.includes('段译'), postState.toggle)
  }

  console.log('\n[5b] 拼写：带连字符 / 空格的词能敲完')
  if (dbPath && fs.existsSync(dbPath)) {
    const Database = (await import('better-sqlite3')).default
    const db = new Database(dbPath)
    db.pragma('busy_timeout = 5000')
    const keepOnly = (headword) => {
      const row = db.prepare('SELECT id FROM words WHERE headword = ?').get(headword)
      if (!row) return false
      db.prepare("DELETE FROM wordbook_membership WHERE book_id = 'cet6-core1500'").run()
      db.prepare(
        "INSERT INTO wordbook_membership (book_id, word_id, position) VALUES ('cet6-core1500', ?, 0)",
      ).run(row.id)
      db.prepare('DELETE FROM word_reviews').run()
      return true
    }
    const readFilled = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.spell-slot')]
          .map((node) => (node.textContent || '').trim())
          .join('')
          .replace(/·/g, ''),
      )
    const hasDone = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('button')].some((node) =>
          /下一个|完成本轮/.test(node.textContent || ''),
        ),
      )

    // 两个模式各干一件事：拼写进去就是中文 + 书写线，不再先认一遍
    {
      await page.goto(`${base}/words/session?deck=all&mode=spell&book=cet6-core1500`, {
        waitUntil: 'networkidle2',
      })
      await page.waitForSelector('.spell-slots', { timeout: 20_000 })
      const spellStart = await page.evaluate(() => ({
        hasMeaning: Boolean(document.querySelector('.spell-study .study-meaning')),
        hasSlots: Boolean(document.querySelector('.spell-slots')),
        hasRecall: Boolean(document.querySelector('.recall-study')),
        leaked: Boolean(document.querySelector('.recognize-word, .spell-visible-word')),
        count: document.querySelector('.session-count')?.textContent?.trim() || '',
        step: document.querySelector('.session-meta .eyebrow, .eyebrow')?.textContent?.trim() || '',
      }))
      check('拼写模式直接进书写线，不再先认一轮', spellStart.hasSlots && !spellStart.hasRecall, JSON.stringify(spellStart))
      check('拼写第一屏先给中文', spellStart.hasMeaning, `中文=${spellStart.hasMeaning}`)
      check('拼写第一屏不把词形摆出来', spellStart.leaked === false, `露词=${spellStart.leaked}`)
      check('计数从 1 开始（没有预热段）', spellStart.count.startsWith('1 /'), spellStart.count)
    }

    // 认词模式走自己的那一套：先看词、再谈认不认识
    {
      await page.goto(`${base}/words/session?deck=all&mode=recall&book=cet6-core1500`, {
        waitUntil: 'networkidle2',
      })
      await page.waitForSelector('.recall-study .recall-word', { timeout: 20_000 })
      const recallStart = await page.evaluate(() => ({
        word: document.querySelector('.recall-word')?.textContent || '',
        hasMeaning: Boolean(document.querySelector('.recall-study .study-meaning')),
        hasSlots: Boolean(document.querySelector('.spell-slots')),
      }))
      check('认词模式给词形、不给释义', recallStart.word.length > 0 && !recallStart.hasMeaning, JSON.stringify(recallStart))
      check('认词模式没有拼写格子', recallStart.hasSlots === false, `格子=${recallStart.hasSlots}`)
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((node) => /看释义/.test(node.textContent || ''))
        btn?.click()
      })
      await page.waitForFunction(() => Boolean(document.querySelector('.recall-study .study-meaning')), {
        timeout: 5_000,
      })
      check('认词翻开后才有释义', true)
    }

    if (keepOnly('up-to-date')) {
      await page.goto(`${base}/words/session?deck=all&mode=spell&book=cet6-core1500`, {
        waitUntil: 'networkidle2',
      })
      // 拼写模式直接就是书写线
      await page.waitForSelector('.spell-slots', { timeout: 20_000 })
      await page.evaluate(() => {
        const input = document.querySelector('input.spell-capture')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, 'upt')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await sleep(500)
      check('连字符位自动补上', (await readFilled()) === 'up-t-', `槽位=${await readFilled()}`)

      // 输入法合成中间态只是候选，不能推进槽位；提交之后才算。
      await page.evaluate(() => {
        const input = document.querySelector('input.spell-capture')
        input.focus()
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        input.value = 'o'
        input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: 'o' }))
      })
      await sleep(300)
      const duringCompose = await readFilled()
      check('输入法合成中不误吃字母', duringCompose === 'up-t-', `槽位=${duringCompose}`)
      await page.evaluate(() => {
        const input = document.querySelector('input.spell-capture')
        input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'o' }))
      })
      await sleep(300)
      const afterCompose = await readFilled()
      check('输入法提交后字母生效', afterCompose === 'up-to-', `槽位=${afterCompose}`)

      // 键声：数一下 AudioContext 真的被调起来多少次（回归：有一版逐字输入静音了）。
      await page.evaluate(() => {
        const proto = window.AudioContext.prototype
        const original = proto.createOscillator
        window.__osc = 0
        proto.createOscillator = function patched(...args) {
          window.__osc += 1
          return original.apply(this, args)
        }
      })
      await page.focus('input.spell-capture')
      for (const char of 'date') {
        await page.keyboard.type(char)
        await sleep(80)
      }
      await sleep(900)
      const osc = await page.evaluate(() => window.__osc || 0)
      check('逐字输入有键声', osc >= 3, `振荡器=${osc}`)
      check('带连字符的词能敲完', await hasDone())
    } else {
      note('带连字符的词能敲完', '临时库里没有 up-to-date')
    }

    if (keepOnly('dispose of')) {
      await page.goto(`${base}/words/session?deck=all&mode=spell&book=cet6-core1500`, {
        waitUntil: 'networkidle2',
      })
      // 拼写模式直接就是书写线
      await page.waitForSelector('.spell-slots', { timeout: 20_000 })
      await page.focus('input.spell-capture')
      for (const char of 'disposeof') {
        await page.keyboard.type(char)
        await sleep(60)
      }
      await sleep(900)
      check('带空格的词能敲完', await hasDone())
    } else {
      note('带空格的词能敲完', '临时库里没有 dispose of')
    }
    db.close()
  } else {
    note('拼写连字符/空格', '没有临时库（--base 模式跳过）')
  }

  console.log('\n[6] 移动端 390 宽度')
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  const mobileRoutes = ['/papers', '/words', '/stats', '/settings', '/login']
  if (attemptId) mobileRoutes.push(`/practice/${attemptId}`, `/result/${attemptId}`)
  for (const route of mobileRoutes) {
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
    // 作答页刻意收起普通导航（练习条优先），不要求底部导航可见
    if (!route.startsWith('/practice')) check(`${route} 显示底部导航`, metrics.mobileNav)
  }

  // 行视图是这一轮新增的流程：窄屏下筛选片、视图切换都要够大，行也要撑得住
  await page.goto(`${base}/papers`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.page', { timeout: 15_000 })
  const mobileRow = await page.evaluate(async () => {
    const buttons = [...document.querySelectorAll('.view-switch-btn')]
    const rowBtn = buttons.find((node) => (node.textContent || '').includes('行视图'))
    if (!rowBtn) return { clicked: false, rows: 0, chipH: 0, switchH: 0, rowH: 0, overflow: 0 }
    rowBtn.click()
    await new Promise((resolve) => setTimeout(resolve, 400))
    const rect = (node) => (node ? Math.round(node.getBoundingClientRect().height) : 0)
    return {
      clicked: true,
      rows: document.querySelectorAll('.paper-row').length,
      chipH: rect(document.querySelector('.filter-chip')),
      switchH: rect(document.querySelector('.view-switch-btn')),
      rowH: rect(document.querySelector('.paper-row')),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }
  })
  check('手机端能切到行视图', mobileRow.clicked && mobileRow.rows > 0, `行数=${mobileRow.rows}`)
  check('手机端筛选片高度不小于 40px', mobileRow.chipH >= 40, `高=${mobileRow.chipH}px`)
  check('手机端视图切换高度不小于 40px', mobileRow.switchH >= 40, `高=${mobileRow.switchH}px`)
  check('手机端行视图无横向溢出', mobileRow.overflow <= 1, `overflow=${mobileRow.overflow}px`)
  check('手机端行高不超过 140px', mobileRow.rows > 0 && mobileRow.rowH <= 140, `行高=${mobileRow.rowH}px`)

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
    await run(browser, server.base, server.dbPath)
  } catch (error) {
    failures += 1
    console.error('\nE2E 中断：', error instanceof Error ? error.message : error)
  } finally {
    await browser.close()
    await server.stop()
  }
  const total = results.length
  const skippedNote = skipped ? `（跳过 ${skipped} 条）` : ''
  console.log(`\n端到端：${total - failures}/${total} 通过${skippedNote}`)
  if (failures) {
    console.log('失败项：')
    for (const item of results.filter((entry) => !entry.ok)) {
      console.log(` - ${item.name}${item.detail ? `：${item.detail}` : ''}`)
    }
    process.exit(1)
  }
}

await main()
