import { API, WEB, attachSession, launch } from '../scripts/audit-shared.mjs'

const results = []
const record = (group, name, ok, detail = '') => {
  results.push({ group, name, ok, detail })
  console.log(`${ok ? '✓' : '✗'} [${group}] ${name}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function run(group, name, fn) {
  try {
    const detail = await fn()
    record(group, name, true, detail ?? '')
  } catch (error) {
    record(group, name, false, error instanceof Error ? error.message : String(error))
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const guest = await fetch(`${API}/api/auth/guest`, { method: 'POST', headers: { origin: WEB } })
assert(guest.ok, `guest → ${guest.status}`)
const cookie = (guest.headers.getSetCookie?.()[0] ?? guest.headers.get('set-cookie')).split(';')[0]
const json = async (pathname, init = {}) => {
  const response = await fetch(API + pathname, {
    ...init,
    headers: { origin: WEB, cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  })
  const data = await response.json().catch(() => null)
  return { status: response.status, data }
}

// ---------------- API ----------------
await run('API', 'GET /api/health', async () => {
  const { status, data } = await json('/api/health')
  assert(status === 200 && data.ok, `status ${status}`)
  return `${data.db.counts.papers} 套 / ${data.db.counts.questions} 题 / 音频 ${data.audio.files}`
})
await run('API', 'GET /api/auth/me', async () => {
  const { data } = await json('/api/auth/me')
  assert(data.user?.id, '没有 user')
  return data.user.id.slice(0, 8)
})
await run('API', 'GET /api/dashboard', async () => {
  const { data } = await json('/api/dashboard')
  const dashboard = data.dashboard
  assert(dashboard?.week?.length === 7, `week ${dashboard?.week?.length}`)
  return `今日新词 ${dashboard.newWords} / 到期 ${dashboard.dueWords} / 连续 ${dashboard.streak} 天`
})
const papers = await json('/api/papers?scope=reading')
await run('API', 'GET /api/papers', async () => {
  assert(papers.data.items?.length > 100, `只有 ${papers.data.items?.length} 套`)
  return `${papers.data.items.length} 套`
})
const paper = papers.data.items.find((item) => item.id === 'cet6-2026-06-set-01') ?? papers.data.items[0]
await run('API', 'GET /api/papers/groups', async () => {
  const { data } = await json('/api/papers/groups')
  assert(data.groups?.length > 0, '没有分组')
  return `${data.groups.length} 组 / 完成 ${data.complete}`
})
await run('API', 'GET /api/papers/:id', async () => {
  const { data } = await json(`/api/papers/${paper.id}?scope=full`)
  assert(data.paper?.sections?.length >= 7, `只有 ${data.paper?.sections?.length} 节`)
  return `${data.paper.sections.length} 节`
})
await run('API', 'GET /api/words/session', async () => {
  const { data } = await json('/api/words/session?level=cet6&deck=core&limit=12')
  assert(data.items?.length > 0, '没有词')
  return `${data.items.length} 词 / 首词 ${data.items[0].headword} / 到期 ${data.dueCount}`
})
await run('API', 'GET /api/words/dict/*', async () => {
  const lookup = await json('/api/words/dict/lookup?q=abandon')
  const reverse = await json('/api/words/dict/reverse?q=放弃')
  const entries = await json('/api/words/dict/entries?level=cet6&q=&page=1')
  const detail = await json('/api/words/dict/entries/abandon')
  assert(lookup.data.entry, 'lookup 空')
  assert(reverse.data.items?.length, 'reverse 空')
  assert(entries.data.items?.length, 'entries 空')
  assert(detail.data.entry, 'detail 空')
  return `lookup / reverse ${reverse.data.items.length} / entries ${entries.data.items.length}`
})
await run('API', 'GET /api/wordbooks{,/system}', async () => {
  const list = await json('/api/wordbooks')
  const system = await json('/api/wordbooks/system')
  assert(system.data.items?.length === 5, `系统词书 ${system.data.items?.length} 本`)
  return `系统 5 本 / 自定义 ${list.data.items.length} 本`
})
await run('API', 'GET /api/settings + 存回', async () => {
  const { data } = await json('/api/settings')
  const before = data.settings.dailyGoal
  const next = before === 25 ? 26 : 25
  const put = await json('/api/settings', { method: 'PUT', body: JSON.stringify({ dailyGoal: next }) })
  assert(put.status === 200 && put.data.settings.dailyGoal === next, '没存上')
  await json('/api/settings', { method: 'PUT', body: JSON.stringify({ dailyGoal: before }) })
  return `每日 ${before} → ${next} → ${before}`
})
await run('API', '生词本 增 → 读 → 删', async () => {
  const add = await json('/api/notebook', { method: 'POST', body: JSON.stringify({ headword: 'abandon', contextEn: 'They had to abandon the plan.' }) })
  assert(add.status === 200 || add.status === 201, `add ${add.status}`)
  const list = await json('/api/notebook?level=all&q=')
  const hit = list.data.items.find((item) => item.headword === 'abandon')
  assert(hit, '列表里没有')
  const del = await json(`/api/notebook/${hit.id}`, { method: 'DELETE' })
  assert([200, 204].includes(del.status), `delete ${del.status}`)
  return `word ${hit.id} 增删通过`
})
const created = await json('/api/attempts', { method: 'POST', body: JSON.stringify({ paperId: paper.id, scope: 'full' }) })
const attemptId = created.data.attemptId
await run('API', 'POST /api/attempts', async () => {
  assert(attemptId, `status ${created.status}`)
  return `${attemptId.slice(0, 8)} resumed=${created.data.resumed}`
})
const detail = await json(`/api/attempts/${attemptId}`)
const sections = detail.data.attempt.sections
const objective = sections.find((section) => section.questions?.length)
const writing = sections.find((section) => section.id.endsWith('-writing'))
const subjectiveSections = sections.filter((section) => !section.questions?.length)
await run('API', '作答 → 逐节提交 → 结卷 → 估分', async () => {
  for (const section of sections.filter((item) => item.questions?.length)) {
    const item = section.questions[0]
    const put = await json(`/api/attempts/${attemptId}/answers/${item.id}`, { method: 'PUT', body: JSON.stringify({ selected: 'A', timeMs: 3000 }) })
    assert(put.status === 200 && put.data.saved, `answer ${section.id} → ${put.status}`)
    const submit = await json(`/api/attempts/${attemptId}/sections/${section.id}/submit`, { method: 'POST' })
    assert(submit.status === 200, `submit ${section.id} → ${submit.status}`)
  }
  for (const section of subjectiveSections) {
    const put = await json(`/api/attempts/${attemptId}/sections/${section.id}/response`, { method: 'PUT', body: JSON.stringify({ content: 'Smoke test paragraph about the line.' }) })
    assert(put.status === 200, `response ${section.id} → ${put.status}`)
    const submit = await json(`/api/attempts/${attemptId}/sections/${section.id}/submit`, { method: 'POST' })
    assert(submit.status === 200, `submit ${section.id} → ${submit.status}`)
  }
  const finish = await json(`/api/attempts/${attemptId}/finish`, { method: 'POST' })
  assert(finish.status === 200, `finish ${finish.status}`)
  const result = await json(`/api/attempts/${attemptId}/result`)
  assert(result.data.result?.score, '没有估分')
  const score = result.data.result.score
  assert(score.max === 710, `满分应为 710，实际 ${score.max}`)
  return `7 节全交 / 估分 ${score.total}/${score.max} / 过线 ${score.passed}`
})
await run('API', '主观题自评（提交后）', async () => {
  const assess = await json(`/api/attempts/${attemptId}/sections/${writing.id}/self-assessment`, {
    method: 'PUT',
    body: JSON.stringify({ scores: { content: 3, organization: 3, language: 3 }, note: 'smoke' }),
  })
  assert(assess.status === 200, `assess ${assess.status}`)
  return 'scores 3/3/3 + note'
})
const question = objective.questions[0]
await run('API', '错题：收藏 / 备注 / 册子 / 统计', async () => {
  const fav = await json(`/api/mistakes/${question.id}/favorite`, { method: 'POST', body: JSON.stringify({ favorite: true }) })
  assert(fav.status === 200, `favorite ${fav.status}`)
  const note = await json(`/api/mistakes/${question.id}/note`, { method: 'PATCH', body: JSON.stringify({ note: 'smoke' }) })
  assert(note.status === 200, `note ${note.status}`)
  const book = await json('/api/mistakes/collections', { method: 'POST', body: JSON.stringify({ title: 'smoke 册', filter: {} }) })
  assert(book.status === 201 || book.status === 200, `collection ${book.status}`)
  const id = book.data.item.id
  const pin = await json(`/api/mistakes/collections/${id}/pin`, { method: 'PATCH', body: JSON.stringify({ pinned: true }) })
  assert(pin.status === 200, `pin ${pin.status}`)
  const rename = await json(`/api/mistakes/collections/${id}`, { method: 'PATCH', body: JSON.stringify({ title: 'smoke 册 2', filter: {} }) })
  assert(rename.status === 200, `rename ${rename.status}`)
  const drop = await json(`/api/mistakes/collections/${id}`, { method: 'DELETE' })
  assert([200, 204].includes(drop.status), `delete ${drop.status}`)
  const stats = await json('/api/mistakes/stats')
  assert(stats.status === 200, `stats ${stats.status}`)
  return '收藏 / 备注 / 建册 / 置顶 / 改名 / 删册 / 统计'
})
await run('API', '批注 写 → 读 → 删', async () => {
  const put = await json(`/api/annotations/question/${question.id}`, { method: 'PUT', body: JSON.stringify({ data: { version: 1, size: { w: 800, h: 600 }, strokes: [] } }) })
  assert(put.status === 200, `put ${put.status}`)
  const list = await json(`/api/annotations?targetType=question&targetId=${question.id}`)
  assert(list.status === 200, `list ${list.status}`)
  const del = await json(`/api/annotations/question/${question.id}`, { method: 'DELETE' })
  assert([200, 204].includes(del.status), `delete ${del.status}`)
  return `question ${question.id}`
})
await run('API', 'GET /api/account/export', async () => {
  const { status, data } = await json('/api/account/export')
  assert(status === 200 && data.app, `status ${status}`)
  return `app=${data.app} / ${Object.keys(data).length} 键`
})

// ---------------- 页面 ----------------
const PAGES = [
  ['今日', '/today'],
  ['真题', '/papers'],
  ['单词', '/words'],
  ['词典', '/dictionary'],
  ['错题本', '/mistakes'],
  ['生词本', '/notebook'],
  ['统计', '/stats'],
  ['我的', '/me'],
  ['开始页', '/welcome'],
  ['登录页', '/login'],
]

const browser = await launch()
let page
try {
  for (const width of [390, 1440]) {
    page = await browser.newPage()
    await page.setViewport({ width, height: width === 390 ? 844 : 900, isMobile: false })
    await attachSession(page, cookie)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 200))
    })

    for (const [name, path] of PAGES) {
      await run(`页面 ${width}`, `${name} ${path}`, async () => {
        errors.length = 0
        const response = await page.goto(`${WEB}${path}`, { waitUntil: 'networkidle2', timeout: 30_000 })
        assert([200, 304].includes(response?.status() ?? 0), `HTTP ${response?.status()}`)
        await page.waitForFunction(() => (document.body.textContent?.length ?? 0) > 120, { timeout: 10_000 })
        const metrics = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          docWidth: document.documentElement.scrollWidth,
          filled: (document.body.innerText || '').trim().length,
        }))
        assert(!metrics.overflow, `横向溢出 docW=${metrics.docWidth}`)
        assert(metrics.filled > 100, `内容过少 ${metrics.filled}`)
        assert(!errors.length, errors[0])
        return `${metrics.filled} 字`
      })
    }
    await page.close()
  }

  // ---------------- 交互流程（1440） ----------------
  page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900, isMobile: false })
  await attachSession(page, cookie)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 200))
  })

  await run('流程', '练习页：切到客观题 → 点选项 → 落库', async () => {
    errors.length = 0
    await page.goto(`${WEB}/practice/${attemptId}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.section-tab', { timeout: 15_000 })
    const switched = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.section-tab')]
      const target = tabs.find((tab) => /听力|Listening|Passage/.test(tab.textContent ?? '')) ?? tabs[1] ?? tabs[0]
      target?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return target?.textContent ?? ''
    })
    await page.waitForSelector('.option-row', { timeout: 15_000 })
    await page.evaluate(() => {
      const row = document.querySelector('.option-row')
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await sleep(700)
    const after = await json(`/api/attempts/${attemptId}`)
    const answered = after.data.attempt.sections.some((section) => section.questions?.some((item) => item.selected))
    assert(answered, '选项没写进作答')
    const fatal = errors.filter((text) => !/cannot be a descendant|cannot be a child|hydration/i.test(text))
    assert(!fatal.length, fatal[0])
    return `切到「${switched.trim()}」后选项已落库${errors.length ? `（另有 ${errors.length} 条 DOM 嵌套警告）` : ''}`
  })

  await run('流程', '练习页：阅读字号 A+ 生效', async () => {
    await page.goto(`${WEB}/practice/${attemptId}`, { waitUntil: 'networkidle2' })
    const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs-passage').trim())
    const clicked = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.reading-scale-btn')]
      const bigger = buttons.find((item) => /增大|A\+/.test(item.getAttribute('aria-label') ?? item.textContent ?? ''))
      bigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return buttons.length
    })
    await sleep(300)
    const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs-passage').trim())
    if (!clicked) return `本小节不显示字号控件（当前 ${before}）`
    assert(before !== after, `字号没变（${before}）`)
    return `${before} → ${after}`
  })

  await run('流程', '背单词（拼写）：逐字母敲进去 → 回车 → 有反馈', async () => {
    // 这一步单独开一页跑：前面那些流程在同一页上折腾过（弹层、播放器、切节），
    // 键盘事件会被残留的焦点/媒体抢走，测出来是假失败。
    const spellPage = await browser.newPage()
    try {
      await attachSession(spellPage, cookie)
      await spellPage.setViewport({ width: 1440, height: 900, isMobile: false })
      await spellPage.goto(`${WEB}/words/session?mode=spell&level=cet6&deck=core&limit=12`, { waitUntil: 'networkidle2' })
      await spellPage.waitForSelector('.spell-slots', { timeout: 15_000 })
      const shown = await spellPage.evaluate(() => document.querySelector('.study-meaning')?.textContent?.trim() ?? '')
      const session = await json('/api/words/session?level=cet6&deck=core&limit=12')
      const items = session.data?.items ?? []
      const hit = items.find((item) => String(item.meaningCn ?? '').trim() === shown)
      assert(hit, `接口 items 里没有释义「${shown}」对应的词`)
      const word = String(hit.headword).toLowerCase()
      await spellPage.evaluate(() => document.querySelector('.spell-capture')?.focus())
      // 打满最后一个字母时这一张卡就结算了，格子会被清空 —— 所以要记「过程中最多填到第几个」，
      // 不能打完再看（会读到 0）。
      let peak = 0
      for (const char of word.split('')) {
        await spellPage.keyboard.type(char)
        await sleep(60)
        const filled = await spellPage.evaluate(() => document.querySelectorAll('.spell-slot.filled').length)
        peak = Math.max(peak, filled)
      }
      assert(peak >= word.length - 1, `只打进 ${peak}/${word.length}（${word}）`)
      await sleep(1200)
      const settled = await spellPage.evaluate(
        () =>
          Boolean(document.querySelector('.study-feedback')) ||
          Boolean(document.querySelector('.revealed-word')) ||
          document.querySelectorAll('.spell-slot.filled').length === 0,
      )
      assert(settled, '打完之后没有结算反馈')
      return `${word}（${word.length} 字母，满格后自动结算）`
    } finally {
      await spellPage.close()
    }
  })

  await run('流程', '背单词（认词）：先不给释义 → 点「看释义」', async () => {
    errors.length = 0
    await page.goto(`${WEB}/words/session?mode=recall&level=cet6&deck=core&limit=12`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.recall-word', { timeout: 15_000 })
    const before = await page.evaluate(() => Boolean(document.querySelector('.study-meaning')))
    assert(!before, '没翻就先给了释义')
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find((item) => /看释义/.test(item.textContent ?? ''))
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await page.waitForSelector('.study-meaning', { timeout: 8000 })
    assert(!errors.length, errors[0])
    return '释义按需出现'
  })

  await run('流程', '词典：输入 abandon 出词条', async () => {
    errors.length = 0
    await page.goto(`${WEB}/dictionary`, { waitUntil: 'networkidle2' })
    const typed = await page.evaluate(async () => {
      const input = document.querySelector('input[type="search"], .dictionary-search input, input[type="text"]')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'abandon')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })
    assert(typed, '找不到搜索框')
    await sleep(1600)
    const hits = await page.evaluate(() => document.body.innerText.includes('abandon'))
    assert(hits, '没搜出 abandon')
    assert(!errors.length, errors[0])
    return 'abandon 命中'
  })

  await run('流程', '主题切换 夜间 ↔ 日间', async () => {
    await page.goto(`${WEB}/today`, { waitUntil: 'networkidle2' })
    const toggle = async () =>
      page.evaluate(() => {
        const button = document.querySelector('[aria-label*="主题"], .theme-toggle, [data-theme-toggle]')
        button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        return document.documentElement.dataset.theme ?? ''
      })
    const before = await page.evaluate(() => document.documentElement.dataset.theme ?? '')
    await toggle()
    await sleep(400)
    const now = await page.evaluate(() => document.documentElement.dataset.theme ?? '')
    await toggle()
    assert(now !== before, `主题没变（${before}）`)
    return `${before || 'day'} → ${now} → 还原`
  })

  await run('流程', '生词本：界面删掉一行', async () => {
    await json('/api/notebook', { method: 'POST', body: JSON.stringify({ headword: 'abandon', contextEn: 'smoke row' }) })
    await page.goto(`${WEB}/notebook`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('.notebook-row', { timeout: 15_000 })
    const count = await page.evaluate(() => document.querySelectorAll('.notebook-row').length)
    await page.evaluate(() => {
      const row = document.querySelector('.notebook-row')
      row?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const button = row?.querySelector('.notebook-row-remove')
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await sleep(500)
    await page.waitForSelector('.modal-panel .btn-danger, .modal-panel button', { timeout: 8000 })
    const confirmed = await page.evaluate(() => {
      const button = document.querySelector('.modal-panel .btn-danger') ?? [...document.querySelectorAll('.modal-panel button')].find((item) => /移除|删除/.test(item.textContent ?? ''))
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return Boolean(button)
    })
    await sleep(1500)
    const after = await page.evaluate(() => document.querySelectorAll('.notebook-row').length)
    assert(confirmed && after < count, `删除没生效 ${count} → ${after}（确认按钮 ${confirmed}）`)
    return `${count} → ${after}`
  })
} finally {
  await browser.close()
}

const failed = results.filter((item) => !item.ok)
console.log(`\n${'─'.repeat(64)}`)
console.log(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
if (failed.length) {
  for (const item of failed) console.log(` ✗ ${item.group} / ${item.name} — ${item.detail}`)
  process.exitCode = 1
} else {
  console.log('全部通过')
}
