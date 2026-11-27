#!/usr/bin/env node
/**
 * API 回归测试。
 *
 * 默认行为：自己拉起一个服务实例（临时数据库 + 随机端口），跑完断言后关掉并删库，
 * 所以不需要先手动 `npm run dev`，也不会污染 server/data/app.db。
 *
 *   npm test                    # 自起服务
 *   node scripts/api-test.mjs --base http://127.0.0.1:8787/api   # 打已有服务（会用你的真实库）
 *   node scripts/api-test.mjs --keep      # 保留临时库，方便事后看数据
 *
 * 任何一条断言失败 → 退出码 1。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const argv = process.argv.slice(2)
const argOf = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : null
}
const has = (name) => argv.includes(name)

const externalBase = argOf('--base')
const keepDb = has('--keep')
const TMP_DB_REL = join('.tmp', `test-api-${process.pid}.db`)
const AUDIO_DIR = join(ROOT, 'data', 'audio')

/* ------------------------------------------------------------------ 断言 */

const results = []
let currentGroup = '(root)'

function group(title) {
  currentGroup = title
  process.stdout.write(`\n\x1b[1m${title}\x1b[0m\n`)
}

function check(name, ok, detail) {
  results.push({ group: currentGroup, name, ok: !!ok, detail })
  const mark = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'
  let line = `  ${mark} ${name}`
  if (!ok && detail !== undefined) line += `\n      → ${format(detail)}`
  process.stdout.write(line + '\n')
  return !!ok
}

/** 没跑成的检查：单独记一类，既不算通过也不算失败。 */
function note(name, detail) {
  results.push({ group: currentGroup, name, ok: true, skipped: true, detail })
  process.stdout.write(`  \x1b[33m·\x1b[0m ${name}\n`)
  return null
}

function eq(name, actual, expected) {
  return check(name, Object.is(actual, expected), `期望 ${format(expected)}，实际 ${format(actual)}`)
}

function format(value) {
  if (typeof value === 'string') return value.length > 400 ? `${value.slice(0, 400)}…` : value
  try {
    const text = JSON.stringify(value)
    return text && text.length > 400 ? `${text.slice(0, 400)}…` : String(text)
  } catch {
    return String(value)
  }
}

/* ---------------------------------------------------------------- 请求层 */

let cookie = ''

async function request(base, path, options = {}) {
  const headers = { ...(options.headers || {}) }
  if (options.body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = cookie
  const res = await fetch(base + path, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const setCookie = res.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const text = await res.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body, headers: res.headers }
}

const json = (body) => ({ body })

/* ------------------------------------------------------------ 服务生命周期 */

function pickPort() {
  return 8910 + Math.floor(Math.random() * 80)
}

async function waitForHealth(base, child, logTail) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`服务进程提前退出（code ${child.exitCode}）\n${logTail()}`)
    }
    try {
      const res = await fetch(`${base}/health`)
      if (res.ok) return
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`服务 90 秒内没有就绪\n${logTail()}`)
}

function isPortBusy(text) {
  return /EADDRINUSE|端口 \d+ 已被占用/.test(text)
}

async function bootServer(attempt = 1) {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true })
  const dbPath = join(ROOT, TMP_DB_REL)
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(dbPath + suffix, { force: true })
  }

  const port = pickPort()
  const base = `http://127.0.0.1:${port}/api`
  const child = spawn(process.execPath, [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: TMP_DB_REL,
      JWT_SECRET: 'api-test-secret',
      AUDIO_DIR,
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const chunks = []
  const collect = (buf) => {
    chunks.push(buf.toString())
    if (chunks.length > 200) chunks.splice(0, chunks.length - 200)
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  const logTail = () => chunks.join('').split('\n').slice(-25).join('\n')

  try {
    await waitForHealth(base, child, logTail)
  } catch (error) {
    // 随机端口撞上别的进程是常态：换一个端口重来，别让整轮测试挂在这上面
    if (attempt < 4 && isPortBusy(String(error?.message ?? ''))) {
      process.stdout.write(`端口 ${port} 被占用，换端口重试（第 ${attempt} 次）\n`)
      return bootServer(attempt + 1)
    }
    throw error
  }
  return { base, child, dbPath, logTail }
}

async function shutdown(server) {
  if (!server) return
  // Windows 上 shell 起的进程树：杀掉 cmd 不等于杀掉 node，sqlite 句柄还开着，
  // 立刻删库会 EBUSY。用 taskkill /T 整棵树，删库再重试几次。
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(server.child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    server.child.kill()
  }
  await new Promise((r) => setTimeout(r, 300))
  if (server.child.exitCode === null) server.child.kill('SIGKILL')
  if (!keepDb) {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = server.dbPath + suffix
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          rmSync(target, { force: true })
          break
        } catch {
          await new Promise((r) => setTimeout(r, 200))
        }
      }
    }
  } else {
    process.stdout.write(`\n临时库保留在 ${server.dbPath}\n`)
  }
}

/* ---------------------------------------------------------------- 测试主体 */

async function run(base) {
  /* 0. 健康检查 */
  group('0. 健康检查')
  const health = await request(base, '/health')
  eq('GET /health 返回 200', health.status, 200)
  check('健康检查带 service 字段', health.body?.service === 'english-school-api', health.body)
  check('健康检查反映数据库可读', health.body?.db?.readable === true, health.body?.db)
  check('健康检查带题库计数', (health.body?.db?.counts?.papers ?? 0) > 0, health.body?.db?.counts)
  check('健康检查带音频目录信息', typeof health.body?.audio?.files === 'number', health.body?.audio)
  const notFound = await request(base, '/no-such-endpoint')
  eq('未知 /api 路由返回 404', notFound.status, 404)

  /* 1. 游客会话 */
  group('1. 游客会话')
  const guest = await request(base, '/auth/guest', { method: 'POST', ...json({}) })
  eq('POST /auth/guest 返回 201', guest.status, 201)
  check('返回游客用户', guest.body?.user?.isGuest === true, guest.body)
  check('下发了会话 Cookie', Boolean(cookie), cookie)
  const me = await request(base, '/auth/me')
  eq('GET /auth/me 返回 200', me.status, 200)
  eq('/auth/me 与登录用户一致', me.body?.user?.id, guest.body?.user?.id)

  /* 2. 设置与当前词书 */
  group('2. 设置与当前词书')
  const settings = await request(base, '/settings')
  eq('GET /settings 返回 200', settings.status, 200)
  eq('默认每日目标 20 词', settings.body?.settings?.dailyGoal, 20)
  check('默认当前词书非空', typeof settings.body?.settings?.activeBook === 'string' && settings.body.settings.activeBook.length > 0, settings.body?.settings)

  const books = await request(base, '/settings/books')
  eq('GET /settings/books 返回 200', books.status, 200)
  check('词书下拉至少 6 项', Array.isArray(books.body?.items) && books.body.items.length >= 6, books.body?.items?.length)

  const badBook = await request(base, '/settings', { method: 'PUT', ...json({ activeBook: 'book-that-does-not-exist' }) })
  eq('不存在的词书被拒绝（400）', badBook.status, 400)

  const badGoal = await request(base, '/settings', { method: 'PUT', ...json({ dailyGoal: 3 }) })
  eq('每日目标 3 词被拒绝（400）', badGoal.status, 400)

  const patchGoal = await request(base, '/settings', { method: 'PUT', ...json({ dailyGoal: 30 }) })
  eq('单独改每日目标成功', patchGoal.status, 200)
  eq('每日目标已生效', patchGoal.body?.settings?.dailyGoal, 30)
  eq('partial 更新不冲掉词书', patchGoal.body?.settings?.activeBook, settings.body?.settings?.activeBook)

  /* 3. 系统词书 */
  group('3. 系统词书')
  const system = await request(base, '/wordbooks/system')
  eq('GET /wordbooks/system 返回 200', system.status, 200)
  const bookList = system.body?.items ?? []
  check('至少 6 本系统词书', bookList.length >= 6, bookList.length)
  check('每本都有 wordCount/dueCount/newCount', bookList.every((b) => typeof b.wordCount === 'number' && typeof b.dueCount === 'number' && typeof b.newCount === 'number'), bookList.map((b) => ({ id: b.id, wordCount: b.wordCount })))
  check('恰好一本标记为当前词书', bookList.filter((b) => b.active).length === 1, bookList.map((b) => [b.id, b.active]))

  const outline = bookList.find((b) => b.id === 'cet6-outline')
  check('存在六级大纲词汇', Boolean(outline), bookList.map((b) => b.id))
  if (outline) check('大纲词书规模 > 5000', outline.wordCount > 5000, outline.wordCount)

  const page1 = await request(base, '/wordbooks/system/cet6-outline?offset=0&limit=5')
  eq('GET /wordbooks/system/:id 返回 200', page1.status, 200)
  eq('分页 limit 生效', page1.body?.words?.length, 5)
  check('分页返回 total', typeof page1.body?.total === 'number' && page1.body.total > 5000, page1.body?.total)
  check('词条字段齐全', page1.body?.words?.every((w) => w.headword && w.book === 'cet6-outline'), page1.body?.words?.[0])

  const searched = await request(base, '/wordbooks/system/cet6-outline?q=aban&limit=5')
  eq('词书内搜索返回 200', searched.status, 200)
  check('搜索命中 abandon', searched.body?.words?.some((w) => w.headword.toLowerCase() === 'abandon'), searched.body?.words?.map((w) => w.headword))

  const wildcard = await request(base, '/wordbooks/system/cet6-outline?q=%25&limit=5')
  check('LIKE 通配符被转义（%s 不当通配符）', wildcard.status === 200 && (wildcard.body?.total ?? 0) < 200, wildcard.body?.total)

  const tooBig = await request(base, '/wordbooks/system/cet6-outline?limit=9999')
  eq('limit 超上限被拒绝（400）', tooBig.status, 400)

  const switchRes = await request(base, '/wordbooks/system/cet6-core1500/active', { method: 'POST' })
  eq('POST /wordbooks/system/:id/active 返回 200', switchRes.status, 200)
  eq('当前词书已切换', switchRes.body?.activeBook, 'cet6-core1500')
  const afterSwitch = await request(base, '/settings')
  eq('切换结果被持久化', afterSwitch.body?.settings?.activeBook, 'cet6-core1500')

  /* 4. Dashboard 按当前词书收敛 */
  group('4. Dashboard 收敛')
  const dash = await request(base, '/dashboard')
  eq('GET /dashboard 返回 200', dash.status, 200)
  const d = dash.body?.dashboard
  check('dashboard 带 wordBook 摘要', d?.wordBook?.id === 'cet6-core1500', d?.wordBook)
  check('未学词数按当前词书收敛（≤ 1500）', typeof d?.newWords === 'number' && d.newWords <= 1500, d?.newWords)
  check('wordBook.total 与词书规模一致', d?.wordBook?.total === 1500, d?.wordBook)

  /* 5. 单词会话与复习 */
  group('5. 单词会话与复习')
  const session = await request(base, '/words/session?deck=core&limit=3')
  eq('GET /words/session 返回 200', session.status, 200)
  eq('会话返回 3 条', session.body?.items?.length, 3)
  eq('会话用的是当前词书', session.body?.book, 'cet6-core1500')
  const firstWord = session.body?.items?.[0]
  check('词条有 headword/id', Boolean(firstWord?.headword && firstWord?.id), firstWord)

  if (firstWord) {
    const review = await request(base, `/words/${firstWord.id}/review`, {
      method: 'POST',
      ...json({ result: 'known', mode: 'spell', errors: 0, durationMs: 1200 }),
    })
    eq('POST /words/:id/review 返回 200', review.status, 200)
    const afterReview = await request(base, '/dashboard')
    check('复习后当日已学 +1', (afterReview.body?.dashboard?.todayWords ?? 0) >= 1, afterReview.body?.dashboard?.todayWords)

    const notebookAdd = await request(base, '/notebook', {
      method: 'POST',
      ...json({ headword: firstWord.headword, contextEn: 'There is a strong correlation.', questionId: null }),
    })
    check('加入生词本成功', notebookAdd.status === 200 || notebookAdd.status === 201, notebookAdd.body)
    eq('生词本条数 +1', (await request(base, '/notebook')).body?.items?.length, 1)
    const notebookSession = await request(base, '/words/session?deck=notebook&limit=5')
    check('生词本会话能取到该词', notebookSession.body?.items?.some((w) => w.headword === firstWord.headword), notebookSession.body?.items?.map((w) => w.headword))
  }

  /* 6. 题库与作答 */
  group('6. 题库与作答')
  const papers = await request(base, '/papers')
  eq('GET /papers 返回 200', papers.status, 200)
  const paperList = papers.body?.items ?? []
  // 默认 scope 是 reading，只有写作+翻译的卷会被过滤掉，所以规模检查要看 scope=full。
  const allPapers = (await request(base, '/papers?scope=full')).body?.items ?? []
  check(`题库至少 50 套（实际 ${allPapers.length}）`, allPapers.length >= 50, allPapers.length)
  const levels = new Set(allPapers.map((paper) => paper.level))
  check('四级与六级都有卷', levels.has('cet4') && levels.has('cet6'), [...levels])
  check('每套都有 level', paperList.every((p) => p.level === 'cet4' || p.level === 'cet6'), paperList.map((p) => p.level).slice(0, 5))

  const target = paperList.find((p) => p.id === 'cet6-2024-06-set-01') ?? paperList[0]
  const fullAttempt = await request(base, '/attempts', { method: 'POST', ...json({ paperId: target.id, scope: 'full' }) })
  check('POST /attempts 返回 200/201', [200, 201].includes(fullAttempt.status), fullAttempt.status)
  const fullId = fullAttempt.body?.attemptId
  check('拿到 attemptId', Boolean(fullId), fullAttempt.body)

  const detail = await request(base, `/attempts/${fullId}`)
  eq('GET /attempts/:id 返回 200', detail.status, 200)
  const sections = detail.body?.attempt?.sections ?? []
  check('整卷尝试含 7 节', sections.length === 7, sections.map((s) => `${s.type}:${s.questions.length}`))

  const listening = sections.find((s) => s.type === 'listening')
  const writing = sections.find((s) => s.type === 'writing')
  const translation = sections.find((s) => s.type === 'translation')
  const reading = sections.find((s) => s.type === 'reading')

  check('听力节有 25 题', listening?.questions?.length === 25, listening?.questions?.length)
  check('听力节带 meta.transcripts', Array.isArray(listening?.meta?.transcripts) && listening.meta.transcripts.length > 0, listening?.meta?.transcripts?.length)
  check('听力原文长度可信（>800 字符）', (listening?.meta?.transcripts?.[0]?.transcript?.length ?? 0) > 800, listening?.meta?.transcripts?.[0]?.transcript?.length)
  check('写作节带 meta.model 范文', (writing?.meta?.model?.length ?? 0) > 300, writing?.meta?.model?.length)
  check('翻译节带 meta.reference 译文', (translation?.meta?.reference?.length ?? 0) > 100, translation?.meta?.reference?.length)

  /* 6b. 四级内容：听力学原文 9/9、范文与译文各 17/18，体验与六级对齐 */
  const cet4Attempt = await request(base, '/attempts', { method: 'POST', ...json({ paperId: 'cet4-2024-06-set-01', scope: 'full' }) })
  check('四级整卷能建尝试', [200, 201].includes(cet4Attempt.status), cet4Attempt.status)
  const cet4Detail = await request(base, `/attempts/${cet4Attempt.body?.attemptId}`)
  const cet4Sections = cet4Detail.body?.attempt?.sections ?? []
  const cet4Listening = cet4Sections.find((s) => s.type === 'listening')
  const cet4Writing = cet4Sections.find((s) => s.type === 'writing')
  const cet4Translation = cet4Sections.find((s) => s.type === 'translation')
  const cet4Groups = cet4Listening?.meta?.transcripts ?? []
  check(`四级听力原文 8 组（实际 ${cet4Groups.length}）`, cet4Groups.length === 8, cet4Groups.map((g) => g.label))
  const cet4Chars = cet4Groups.reduce((sum, group) => sum + (group.transcript?.length ?? 0), 0)
  check(`四级听力原文总量可信（实际 ${cet4Chars} 字符）`, cet4Chars > 8000, cet4Chars)
  check('四级各组原文都不短（>400 字符）', cet4Groups.every((group) => (group.transcript?.length ?? 0) > 400), cet4Groups.map((g) => g.transcript?.length))
  check('四级写作有范文', (cet4Writing?.meta?.model?.length ?? 0) > 500, cet4Writing?.meta?.model?.length)
  check('四级翻译有参考译文', (cet4Translation?.meta?.reference?.length ?? 0) > 300, cet4Translation?.meta?.reference?.length)

  /* 7. 防泄题 */
  group('7. 提交前不泄题')
  const before = reading?.questions?.[0]
  check('未提交时不下发 correctAnswer', before?.correctAnswer === undefined || before?.correctAnswer === null, before?.correctAnswer)
  check(
    '未提交时不下发 explanation',
    before?.explanation === undefined || before?.explanation === null || Object.keys(before.explanation || {}).length === 0,
    before?.explanation,
  )

  /* 8. 题型范围校验（越权写） */
  group('8. 作答范围校验')
  const readingAttempt = await request(base, '/attempts', { method: 'POST', ...json({ paperId: target.id, scope: 'reading' }) })
  const readingId = readingAttempt.body?.attemptId
  check('阅读模式尝试创建成功', Boolean(readingId), readingAttempt.body)
  const readingDetail = await request(base, `/attempts/${readingId}`)
  const readingSections = readingDetail.body?.attempt?.sections ?? []
  check(
    '阅读模式只含阅读类小节',
    readingSections.every((s) => ['cloze', 'matching', 'reading'].includes(s.type)),
    readingSections.map((s) => s.type),
  )

  const listeningQuestion = listening?.questions?.[0]
  const outOfScope = await request(base, `/attempts/${readingId}/answers/${listeningQuestion?.id}`, {
    method: 'PUT',
    ...json({ selected: 'A', uncertain: null, timeMs: 1000 }),
  })
  eq('往阅读尝试里写听力答案被拒绝（400）', outOfScope.status, 400)
  check('拒绝码是 OUT_OF_SCOPE', outOfScope.body?.error?.code === 'OUT_OF_SCOPE', outOfScope.body)

  const writingSection = sections.find((s) => s.type === 'writing')
  const outOfScopeDraft = await request(base, `/attempts/${readingId}/sections/${writingSection?.id}/response`, {
    method: 'PUT',
    ...json({ content: '跨范围写草稿' }),
  })
  eq('往阅读尝试里存写作草稿被拒绝（400）', outOfScopeDraft.status, 400)

  /* 9. 答题与不确定标记 */
  group('9. 答题与不确定标记')
  const readQ = readingSections.find((s) => s.type === 'reading')?.questions?.[0]
  const badUncertain = await request(base, `/attempts/${readingId}/answers/${readQ?.id}`, {
    method: 'PUT',
    ...json({ selected: 'A', uncertain: 'C', timeMs: 1000 }),
  })
  eq('不确定标记与选项不一致被拒绝（400）', badUncertain.status, 400)

  const okSave = await request(base, `/attempts/${readingId}/answers/${readQ?.id}`, {
    method: 'PUT',
    ...json({ selected: 'A', uncertain: 'A', timeMs: 1000 }),
  })
  eq('正常保存答案返回 200', okSave.status, 200)
  eq('回写 selected', okSave.body?.selected, 'A')

  const emptyAnswer = await request(base, `/attempts/${readingId}/answers/${readQ?.id}`, {
    method: 'PUT',
    ...json({ selected: '', uncertain: null, timeMs: 0 }),
  })
  eq('空选项被 schema 拒绝（400）', emptyAnswer.status, 400)

  /* 10. 提交与结果 */
  group('10. 提交与结果')
  const targetSection = readingSections.find((s) => s.type === 'reading')
  const submit = await request(base, `/attempts/${readingId}/sections/${targetSection?.id}/submit`, { method: 'POST' })
  eq('提交小节返回 200', submit.status, 200)
  const submittedQuestions = submit.body?.section?.questions ?? []
  check('提交后本节返回了题目', submittedQuestions.length > 0, submittedQuestions.length)
  check(
    '提交后每题都下发 correctAnswer',
    submittedQuestions.length > 0 && submittedQuestions.every((q) => typeof q.correctAnswer === 'string'),
    submittedQuestions[0]?.correctAnswer,
  )
  check(
    '正确数不超过题目数',
    (submit.body?.section?.correctCount ?? 0) <= (submit.body?.section?.totalCount ?? 0),
    `${submit.body?.section?.correctCount}/${submit.body?.section?.totalCount}`,
  )

  const resubmit = await request(base, `/attempts/${readingId}/sections/${targetSection?.id}/submit`, { method: 'POST' })
  check('重复提交不会炸（200 或 409）', [200, 409].includes(resubmit.status), resubmit.status)

  const result = await request(base, `/attempts/${readingId}/result`)
  eq('GET /attempts/:id/result 返回 200', result.status, 200)
  check('结果含四象限统计', result.body?.result?.quadrants !== undefined, result.body?.result)

  /* 11. 音频流 */
  group('11. 音频流')
  const audioFile = listening?.audioFile
  // 路径穿越是路由行为，与「这台机器上有没有 mp3」无关，必须单独断言
  const traversal = await fetch(`${base}/media/listening/${encodeURIComponent('../../.env')}`)
  check('路径穿越被挡住（非 200）', traversal.status !== 200, traversal.status)
  if (audioFile && existsSync(join(AUDIO_DIR, audioFile))) {
    const head = await fetch(`${base}/media/listening/${audioFile}`, { headers: { range: 'bytes=0-1023' } })
    eq('音频 Range 请求返回 206', head.status, 206)
    const buf = Buffer.from(await head.arrayBuffer())
    check('返回 1024 字节', buf.length === 1024, buf.length)
  } else {
    // 没有 mp3 就没有可断言的对象：记成 skipped，不能因为「没跑」而算通过
    note(`音频未就绪：${audioFile ?? '(该卷无音频)'} 不在 data/audio（npm run seed:audio 后自动启用）`)
  }

  /* 12. 词书隐藏与当前词书的一致性 */
  group('12. 词书隐藏与当前词书')
  const activeNow = (await request(base, '/settings')).body?.settings?.activeBook
  const hideActive = await request(base, '/wordbooks/hidden', { method: 'POST', ...json({ bookId: activeNow }) })
  eq('隐藏当前词书被拒绝（400）', hideActive.status, 400)

  const otherBook = bookList.find((item) => item.id !== activeNow)
  const hideOther = await request(base, '/wordbooks/hidden', { method: 'POST', ...json({ bookId: otherBook?.id }) })
  eq('隐藏其他词书返回 204', hideOther.status, 204)
  const afterHide = (await request(base, '/wordbooks/system')).body?.items ?? []
  const hiddenRow = afterHide.find((item) => item.id === otherBook?.id)
  check('列表把该书标记为已隐藏', hiddenRow?.hidden === true, hiddenRow)

  const activateOther = await request(base, `/wordbooks/system/${otherBook?.id}/active`, { method: 'POST' })
  eq('把隐藏的书设为当前词书返回 200', activateOther.status, 200)
  const afterActivate = (await request(base, '/wordbooks/system')).body?.items ?? []
  const activeRow = afterActivate.find((item) => item.id === otherBook?.id)
  check('设为当前词书后自动取消隐藏', activeRow?.hidden === false && activeRow?.active === true, activeRow)

  const fullList = await request(base, '/papers?scope=full')
  eq('整卷列表返回 200', fullList.status, 200)
  const fullItems = fullList.body?.items ?? []
  const sectionSum = fullItems.reduce((sum, item) => sum + item.sectionCount, 0)
  check(
    '整卷列表每卷 2–7 节（源里缺听力/只给写作翻译的卷会更少）',
    fullItems.length > 0 && fullItems.every((item) => item.sectionCount >= 2 && item.sectionCount <= 7),
    fullItems.map((item) => `${item.id}:${item.sectionCount}`).slice(0, 4),
  )
  check('整卷小节总数与题库规模一致（≥300）', sectionSum >= 300, sectionSum)
  check(
    '整卷列表题目数都大于 0（只有写作+翻译的卷没有选择题）',
    fullItems.every((item) => item.questionCount > 0 || item.sectionCount <= 2),
    fullItems.filter((item) => item.questionCount === 0).map((item) => item.id),
  )

  /* 13. 缺陷回归（2026-11-27 一轮代码审查里修掉的问题） */
  group('13. 缺陷回归')

  // ① 最近一次作答的题数要按 scope 统计。以前 dashboard 直接数整卷题目，
  //    只做了阅读的尝试会显示成「已答 30 / 全卷 100」。
  const scopedDash = (await request(base, '/dashboard')).body?.dashboard
  const lastAttempt = scopedDash?.lastAttempt
  const fullQuestionCount = sections.reduce((sum, s) => sum + (s.questions?.length ?? 0), 0)
  eq('最近一次作答是刚才的阅读尝试', lastAttempt?.scope, 'reading')
  check(
    `题数按范围算（${lastAttempt?.questionCount} < 整卷 ${fullQuestionCount}）`,
    typeof lastAttempt?.questionCount === 'number' && lastAttempt.questionCount > 0 && lastAttempt.questionCount < fullQuestionCount,
    lastAttempt?.questionCount,
  )

  // ② 生词本的 book 字段以前恒为 '2026-06'（SQL 压根没 SELECT w.book），
  //    于是按词书筛生词永远只看到本套核心词；level 默认又被强制成 cet6，
  //    四级生词存进去就再也筛不出来。这里挑一个「只在四级大纲词书里」的词
  //    验证 book 与 level 两件事。
  const cet4Page = await request(base, '/wordbooks/system/cet4-outline?limit=8')
  const cet4Words = cet4Page.body?.words ?? []
  check('四级大纲词书能取到词条', cet4Words.length > 0, cet4Words.length)
  // 找一个不在六级大纲里的四级词（真正的四级独有词，words.level 一定是 cet4）。
  // 实测四级大纲 4424 词里只有 insert 这一个不在六级大纲里，所以直接点名。
  const cet4Only = 'insert'
  for (const headword of [...cet4Words.map((word) => word.headword), cet4Only]) {
    await request(base, '/notebook', {
      method: 'POST',
      ...json({ headword, contextEn: 'Regression check for notebook book/level columns.', questionId: null }),
    })
  }
  const notebookAll = await request(base, '/notebook')
  eq('GET /notebook 返回 200', notebookAll.status, 200)
  const notebookItems = notebookAll.body?.items ?? []
  check(
    '生词条目带真实 book（能取到 cet6-outline）',
    notebookItems.some((item) => item.book === 'cet6-outline'),
    notebookItems.map((item) => `${item.headword}:${item.book}`),
  )
  check('生词 book 不是硬编码常量', new Set(notebookItems.map((item) => item.book)).size > 1, notebookItems.map((item) => item.book))
  const notebookCet6 = await request(base, '/notebook?level=cet6')
  const notebookCet4 = await request(base, '/notebook?level=cet4')
  eq('不带 level 时默认全部（= cet6 + cet4 条数）', notebookAll.body?.items?.length, (notebookCet6.body?.items?.length ?? 0) + (notebookCet4.body?.items?.length ?? 0))
  check(
    'level=cet4 能筛出四级生词（默认不再强制 cet6）',
    (notebookCet4.body?.items?.length ?? 0) > 0 && notebookCet4.body?.items?.every((item) => item.level === 'cet4'),
    { cet4: notebookCet4.body?.items?.length, all: notebookItems.length, sample: notebookCet4.body?.items?.[0] },
  )

  // ③ 批注的 targetId 以前不校验长度，任意长字符串都能进库。
  const longTarget = await request(base, `/annotations/section/${'a'.repeat(121)}`, {
    method: 'PUT',
    ...json({ data: { version: 1, size: { w: 120, h: 80 }, strokes: [] } }),
  })
  eq('超长 targetId 被拒绝（400）', longTarget.status, 400)

  // ④ 备份导入以前不设条数上限，10MB JSON 能灌进几万行。
  //    这里只测「超限被拒」：真跑成功导入会清空当前用户 7 张表，前面组的
  //    数据就全没了。
  const oversized = await request(base, '/account/import', {
    method: 'POST',
    ...json({ app: 'english-school', version: 1, attempts: Array.from({ length: 2001 }, () => ({})) }),
  })
  eq('超量备份被拒绝（400）', oversized.status, 400)
  check('拒绝码是 BACKUP_TOO_LARGE', oversized.body?.error?.code === 'BACKUP_TOO_LARGE', oversized.body)

  // ⑤ 错题总数以前取「最近 400 行取样」的 size，超过 400 条就不再增长。
  const mistakes = await request(base, '/mistakes')
  eq('GET /mistakes 返回 200', mistakes.status, 200)
  check('错题字段齐全', (mistakes.body?.items ?? []).every((item) => item.questionId && item.paperId), mistakes.body?.items?.[0])
  check(
    '错题总数不小于本页条数',
    (mistakes.body?.total ?? 0) >= (mistakes.body?.items?.length ?? 0),
    { total: mistakes.body?.total, items: mistakes.body?.items?.length },
  )

  /* 14. 未登录访问控制 */
  group('14. 未登录')
  cookie = ''
  const anonDashboard = await request(base, '/dashboard')
  eq('未登录访问 /dashboard 返回 401', anonDashboard.status, 401)
  const anonSettings = await request(base, '/settings')
  eq('未登录访问 /settings 返回 401', anonSettings.status, 401)
}

/* ------------------------------------------------------------------ 主流程 */

let server = null
let exitCode = 0
const startedAt = Date.now()

try {
  if (externalBase) {
    process.stdout.write(`对已有服务测试：${externalBase}\n`)
    await run(externalBase.replace(/\/$/, ''))
  } else {
    process.stdout.write('启动隔离测试服务…\n')
    server = await bootServer()
    process.stdout.write(`已就绪：${server.base}（临时库 ${TMP_DB_REL}）\n`)
    await run(server.base)
  }
} catch (error) {
  exitCode = 1
  results.push({ group: currentGroup, name: '执行中断', ok: false, detail: String(error) })
  process.stderr.write(`\n\x1b[31m执行中断\x1b[0m\n${error?.stack || error}\n`)
  if (server) process.stderr.write(`\n--- 服务日志尾部 ---\n${server.logTail()}\n`)
} finally {
  await shutdown(server)
}

const failed = results.filter((r) => !r.ok)
const skipped = results.filter((r) => r.skipped)
const passed = results.filter((r) => r.ok && !r.skipped)
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
process.stdout.write(`\n${'-'.repeat(52)}\n`)
process.stdout.write(
  `共 ${passed.length} 条断言，通过 ${passed.length}，失败 ${failed.length}` +
    `${skipped.length ? `，跳过 ${skipped.length}` : ''}（${seconds}s）\n`,
)
if (failed.length) {
  process.stdout.write('\n失败明细：\n')
  for (const f of failed) {
    process.stdout.write(`  ✗ [${f.group}] ${f.name}\n      → ${format(f.detail)}\n`)
  }
  exitCode = 1
} else {
  process.stdout.write('\x1b[32m全部通过\x1b[0m\n')
}
process.exit(exitCode)
