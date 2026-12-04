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
  // 允许显式传一个「旧 cookie」，用来验证令牌版本失效（不传则用当前会话）
  if (options.cookie !== undefined) headers.cookie = options.cookie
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
  const child = spawn(
    process.execPath,
    [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/index.ts'],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: TMP_DB_REL,
        JWT_SECRET: 'api-test-secret-0123456789abcdef0123',
        AUDIO_DIR,
        // 一轮要建十几个游客，生产默认 5 次/小时会让它中途 429；真用户碰不到这个量。
        GUEST_RATE_LIMIT_MAX: '200',
        NODE_ENV: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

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
  check(
    '默认当前词书非空',
    typeof settings.body?.settings?.activeBook === 'string' && settings.body.settings.activeBook.length > 0,
    settings.body?.settings,
  )

  const books = await request(base, '/settings/books')
  eq('GET /settings/books 返回 200', books.status, 200)
  // 词书数量跟着 data/seed/vocab 走：本套核心词、全题库高频词相继退役后是 5 本
  check(
    '词书下拉至少 5 项',
    Array.isArray(books.body?.items) && books.body.items.length >= 5,
    books.body?.items?.length,
  )

  const badBook = await request(base, '/settings', {
    method: 'PUT',
    ...json({ activeBook: 'book-that-does-not-exist' }),
  })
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
  check('至少 5 本系统词书', bookList.length >= 5, bookList.length)
  check(
    '每本都有 wordCount/dueCount/newCount',
    bookList.every(
      (b) =>
        typeof b.wordCount === 'number' && typeof b.dueCount === 'number' && typeof b.newCount === 'number',
    ),
    bookList.map((b) => ({ id: b.id, wordCount: b.wordCount })),
  )
  check(
    '恰好一本标记为当前词书',
    bookList.filter((b) => b.active).length === 1,
    bookList.map((b) => [b.id, b.active]),
  )

  const outline = bookList.find((b) => b.id === 'cet6-outline')
  check(
    '存在六级大纲词汇',
    Boolean(outline),
    bookList.map((b) => b.id),
  )
  if (outline) check('大纲词书规模 > 5000', outline.wordCount > 5000, outline.wordCount)

  const page1 = await request(base, '/wordbooks/system/cet6-outline?offset=0&limit=5')
  eq('GET /wordbooks/system/:id 返回 200', page1.status, 200)
  eq('分页 limit 生效', page1.body?.words?.length, 5)
  check('分页返回 total', typeof page1.body?.total === 'number' && page1.body.total > 5000, page1.body?.total)
  check(
    '词条字段齐全',
    page1.body?.words?.every((w) => w.headword && w.book === 'cet6-outline'),
    page1.body?.words?.[0],
  )

  const searched = await request(base, '/wordbooks/system/cet6-outline?q=aban&limit=5')
  eq('词书内搜索返回 200', searched.status, 200)
  check(
    '搜索命中 abandon',
    searched.body?.words?.some((w) => w.headword.toLowerCase() === 'abandon'),
    searched.body?.words?.map((w) => w.headword),
  )

  const wildcard = await request(base, '/wordbooks/system/cet6-outline?q=%25&limit=5')
  check(
    'LIKE 通配符被转义（%s 不当通配符）',
    wildcard.status === 200 && (wildcard.body?.total ?? 0) < 200,
    wildcard.body?.total,
  )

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
  check(
    '未学词数按当前词书收敛（≤ 1500）',
    typeof d?.newWords === 'number' && d.newWords <= 1500,
    d?.newWords,
  )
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
    check(
      '复习后当日已学 +1',
      (afterReview.body?.dashboard?.todayWords ?? 0) >= 1,
      afterReview.body?.dashboard?.todayWords,
    )

    const notebookAdd = await request(base, '/notebook', {
      method: 'POST',
      ...json({
        headword: firstWord.headword,
        contextEn: 'There is a strong correlation.',
        questionId: null,
      }),
    })
    check('加入生词本成功', notebookAdd.status === 200 || notebookAdd.status === 201, notebookAdd.body)
    eq('生词本条数 +1', (await request(base, '/notebook')).body?.items?.length, 1)
    const notebookSession = await request(base, '/words/session?deck=notebook&limit=5')
    check(
      '生词本会话能取到该词',
      notebookSession.body?.items?.some((w) => w.headword === firstWord.headword),
      notebookSession.body?.items?.map((w) => w.headword),
    )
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
  check(
    '每套都有 level',
    paperList.every((p) => p.level === 'cet4' || p.level === 'cet6'),
    paperList.map((p) => p.level).slice(0, 5),
  )

  const target = paperList.find((p) => p.id === 'cet6-2024-06-set-01') ?? paperList[0]
  const fullAttempt = await request(base, '/attempts', {
    method: 'POST',
    ...json({ paperId: target.id, scope: 'full' }),
  })
  check('POST /attempts 返回 200/201', [200, 201].includes(fullAttempt.status), fullAttempt.status)
  const fullId = fullAttempt.body?.attemptId
  check('拿到 attemptId', Boolean(fullId), fullAttempt.body)

  const detail = await request(base, `/attempts/${fullId}`)
  eq('GET /attempts/:id 返回 200', detail.status, 200)
  const sections = detail.body?.attempt?.sections ?? []
  check(
    '整卷尝试含 7 节',
    sections.length === 7,
    sections.map((s) => `${s.type}:${s.questions.length}`),
  )

  const listening = sections.find((s) => s.type === 'listening')
  const writing = sections.find((s) => s.type === 'writing')
  const translation = sections.find((s) => s.type === 'translation')
  const reading = sections.find((s) => s.type === 'reading')

  check('听力节有 25 题', listening?.questions?.length === 25, listening?.questions?.length)
  check(
    '听力节带 meta.transcripts',
    Array.isArray(listening?.meta?.transcripts) && listening.meta.transcripts.length > 0,
    listening?.meta?.transcripts?.length,
  )
  check(
    '听力原文长度可信（>800 字符）',
    (listening?.meta?.transcripts?.[0]?.transcript?.length ?? 0) > 800,
    listening?.meta?.transcripts?.[0]?.transcript?.length,
  )
  check('写作节带 meta.model 范文', (writing?.meta?.model?.length ?? 0) > 300, writing?.meta?.model?.length)
  check(
    '翻译节带 meta.reference 译文',
    (translation?.meta?.reference?.length ?? 0) > 100,
    translation?.meta?.reference?.length,
  )

  /* 6b. 四级内容：听力学原文 9/9、范文与译文各 17/18，体验与六级对齐 */
  const cet4Attempt = await request(base, '/attempts', {
    method: 'POST',
    ...json({ paperId: 'cet4-2024-06-set-01', scope: 'full' }),
  })
  check('四级整卷能建尝试', [200, 201].includes(cet4Attempt.status), cet4Attempt.status)
  const cet4Detail = await request(base, `/attempts/${cet4Attempt.body?.attemptId}`)
  const cet4Sections = cet4Detail.body?.attempt?.sections ?? []
  const cet4Listening = cet4Sections.find((s) => s.type === 'listening')
  const cet4Writing = cet4Sections.find((s) => s.type === 'writing')
  const cet4Translation = cet4Sections.find((s) => s.type === 'translation')
  const cet4Groups = cet4Listening?.meta?.transcripts ?? []
  check(
    `四级听力原文 8 组（实际 ${cet4Groups.length}）`,
    cet4Groups.length === 8,
    cet4Groups.map((g) => g.label),
  )
  const cet4Chars = cet4Groups.reduce((sum, group) => sum + (group.transcript?.length ?? 0), 0)
  check(`四级听力原文总量可信（实际 ${cet4Chars} 字符）`, cet4Chars > 8000, cet4Chars)
  check(
    '四级各组原文都不短（>400 字符）',
    cet4Groups.every((group) => (group.transcript?.length ?? 0) > 400),
    cet4Groups.map((g) => g.transcript?.length),
  )
  check('四级写作有范文', (cet4Writing?.meta?.model?.length ?? 0) > 500, cet4Writing?.meta?.model?.length)
  check(
    '四级翻译有参考译文',
    (cet4Translation?.meta?.reference?.length ?? 0) > 300,
    cet4Translation?.meta?.reference?.length,
  )

  /* 7. 防泄题 */
  group('7. 提交前不泄题')
  const before = reading?.questions?.[0]
  check(
    '未提交时不下发 correctAnswer',
    before?.correctAnswer === undefined || before?.correctAnswer === null,
    before?.correctAnswer,
  )
  check(
    '未提交时不下发 explanation',
    before?.explanation === undefined ||
      before?.explanation === null ||
      Object.keys(before.explanation || {}).length === 0,
    before?.explanation,
  )

  /* 8. 题型范围校验（越权写） */
  group('8. 作答范围校验')
  const readingAttempt = await request(base, '/attempts', {
    method: 'POST',
    ...json({ paperId: target.id, scope: 'reading' }),
  })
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
  const outOfScopeDraft = await request(
    base,
    `/attempts/${readingId}/sections/${writingSection?.id}/response`,
    {
      method: 'PUT',
      ...json({ content: '跨范围写草稿' }),
    },
  )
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
  const submit = await request(base, `/attempts/${readingId}/sections/${targetSection?.id}/submit`, {
    method: 'POST',
  })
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

  const resubmit = await request(base, `/attempts/${readingId}/sections/${targetSection?.id}/submit`, {
    method: 'POST',
  })
  check('重复提交不会炸（200 或 409）', [200, 409].includes(resubmit.status), resubmit.status)

  const result = await request(base, `/attempts/${readingId}/result`)
  eq('GET /attempts/:id/result 返回 200', result.status, 200)
  check('结果含四象限统计', result.body?.result?.quadrants !== undefined, result.body?.result)
  const score = result.body?.result?.score
  check('结果含 710 估分', typeof score?.total === 'number' && score.max > 600, score)
  check(
    '估分三项都不超过分项满分',
    typeof score?.listening === 'number' &&
      score.listening <= 248.5 &&
      score.reading <= 248.5 &&
      score.writing <= 212.5,
    score,
  )
  check('估分带及格线与差值', score?.passLine === 425 && typeof score.margin === 'number', score)
  const dashboard = await request(base, '/dashboard')
  const byType = dashboard.body?.dashboard?.papers?.byType
  check('统计页拿到题型诊断', Array.isArray(byType) && byType.length > 0, byType)
  check(
    '题型诊断字段完整（正确率与均时）',
    Array.isArray(byType) &&
      byType.every(
        (row) =>
          typeof row.label === 'string' &&
          typeof row.accuracy === 'number' &&
          row.accuracy >= 0 &&
          row.accuracy <= 100 &&
          typeof row.avgSeconds === 'number',
      ),
    byType,
  )

  /* 11. 音频流 */
  group('11. 音频流')
  const audioFile = listening?.audioFile
  // 路径穿越是路由行为，与「这台机器上有没有 mp3」无关，必须单独断言
  const traversal = await fetch(`${base}/media/listening/${encodeURIComponent('../../.env')}`)
  check('路径穿越被挡住（非 200）', traversal.status !== 200, traversal.status)
  // 没有票据就不给下载：这是本轮补上的漏洞（文件名可枚举，1.74 GB 音频曾被公开取走）
  const unsigned = await fetch(`${base}/media/listening/${encodeURIComponent(audioFile ?? 'x.mp3')}`)
  eq('没有票据的音频请求被拒绝', unsigned.status, 403)
  const signedUrl = listening?.audioUrl || ''
  check('小节里下发了签名地址', signedUrl.includes('?e=') && signedUrl.includes('&t='), signedUrl || '(空)')
  const expired = await fetch(
    `${base}/media/listening/${encodeURIComponent(audioFile ?? 'x.mp3')}?e=1&t=deadbeef`,
  )
  eq('过期票据被拒绝', expired.status, 403)
  if (audioFile && existsSync(join(AUDIO_DIR, audioFile))) {
    // 票据现在绑到用户：不带同一会话的 cookie，拿到的票据也取不走（403）。
    const head = await fetch(`${base}${signedUrl.replace(/^\/api/, '')}`, {
      headers: { range: 'bytes=0-1023', cookie },
    })
    eq('音频 Range 请求返回 206', head.status, 206)
    const buf = Buffer.from(await head.arrayBuffer())
    check('返回 1024 字节', buf.length === 1024, buf.length)
    const plain = await fetch(`${base}${signedUrl.replace(/^\/api/, '')}`, { headers: { cookie } })
    eq('带票据的整段请求返回 200', plain.status, 200)
    check(
      '音频带长缓存头',
      String(plain.headers.get('cache-control') || '').length > 0,
      plain.headers.get('cache-control') || '(空)',
    )
    // 票据绑用户：另一张会话拿同一条链接也取不走
    const stranger = await fetch(`${base}/auth/guest`, { method: 'POST' })
    const strangerCookie = (stranger.headers.get('set-cookie') || '').split(';')[0]
    const stolen = await fetch(`${base}${signedUrl.replace(/^\/api/, '')}`, {
      headers: { range: 'bytes=0-1023', cookie: strangerCookie },
    })
    eq('别的会话拿同一张票据被拒绝', stolen.status, 403)
  } else {
    // 没有 mp3 就没有可断言的对象：记成 skipped，不能因为「没跑」而算通过
    note(`音频未就绪：${audioFile ?? '(该卷无音频)'} 不在 data/audio（npm run seed:audio 后自动启用）`)
  }

  /* 11b. 单词发音（预生成录音，公开 + 长缓存） */
  group('11b. 单词发音')
  // 路径处理与拒绝是路由行为，跟本机有没有生成录音无关
  const badWord = await fetch(`${base}/words/audio/!!!`)
  eq('非法词形返回 204（没有录音，不是错误）', badWord.status, 204)
  const missingWord = await fetch(`${base}/words/audio/zzzznotaword`)
  eq('没有录音的单词返回 204', missingWord.status, 204)
  const wordAudioPath = join(AUDIO_DIR, 'words', 'abandon.mp3')
  if (existsSync(wordAudioPath)) {
    const wordRes = await fetch(`${base}/words/audio/abandon`)
    eq('有录音的单词返回 200', wordRes.status, 200)
    check('返回 audio/mpeg', String(wordRes.headers.get('content-type') || '').includes('audio'), wordRes.headers.get('content-type'))
    check(
      '单词录音带 immutable 缓存头',
      String(wordRes.headers.get('cache-control') || '').includes('immutable'),
      wordRes.headers.get('cache-control') || '(空)',
    )
    const bytes = Buffer.from(await wordRes.arrayBuffer())
    check('录音不是空文件', bytes.length > 800, bytes.length)
  } else {
    note('单词录音未生成：data/audio/words/abandon.mp3 不存在（npm run words:audio 后自动启用）')
  }

  /* 12. 词书隐藏与当前词书的一致性 */
  group('12. 词书隐藏与当前词书')
  const activeNow = (await request(base, '/settings')).body?.settings?.activeBook
  const hideActive = await request(base, '/wordbooks/hidden', {
    method: 'POST',
    ...json({ bookId: activeNow }),
  })
  eq('隐藏当前词书被拒绝（400）', hideActive.status, 400)

  const otherBook = bookList.find((item) => item.id !== activeNow)
  const hideOther = await request(base, '/wordbooks/hidden', {
    method: 'POST',
    ...json({ bookId: otherBook?.id }),
  })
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
    typeof lastAttempt?.questionCount === 'number' &&
      lastAttempt.questionCount > 0 &&
      lastAttempt.questionCount < fullQuestionCount,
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
  check(
    '生词 book 不是硬编码常量',
    new Set(notebookItems.map((item) => item.book)).size > 1,
    notebookItems.map((item) => item.book),
  )
  const notebookCet6 = await request(base, '/notebook?level=cet6')
  const notebookCet4 = await request(base, '/notebook?level=cet4')
  eq(
    '不带 level 时默认全部（= cet6 + cet4 条数）',
    notebookAll.body?.items?.length,
    (notebookCet6.body?.items?.length ?? 0) + (notebookCet4.body?.items?.length ?? 0),
  )
  check(
    'level=cet4 能筛出四级生词（默认不再强制 cet6）',
    (notebookCet4.body?.items?.length ?? 0) > 0 &&
      notebookCet4.body?.items?.every((item) => item.level === 'cet4'),
    {
      cet4: notebookCet4.body?.items?.length,
      all: notebookItems.length,
      sample: notebookCet4.body?.items?.[0],
    },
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
  check(
    '错题字段齐全',
    (mistakes.body?.items ?? []).every((item) => item.questionId && item.paperId),
    mistakes.body?.items?.[0],
  )
  check('错题总数不小于本页条数', (mistakes.body?.total ?? 0) >= (mistakes.body?.items?.length ?? 0), {
    total: mistakes.body?.total,
    items: mistakes.body?.items?.length,
  })

  /* 13d. 译文覆盖（m12915：阅读类每节都要有中文，机器译也算）
     注意：v0.73 起，选词填空与长篇阅读的原文换成了在线题库的人工录入版
     （PDF 文本层有 OCR 噪声），段译随原文一起作废、正在重跑。
     所以这里不再要求「每节都有」，而是守住三条真正的不变量：
     细读必须齐全、有中文的节不能只翻半截、译文中不能堆出重复段。 */
  group('13d. 译文覆盖')
  {
    const detail = await request(base, `/attempts/${fullId}`)
    // request() 包了一层 { status, body }；真正的载荷在 body.attempt.sections
    const detailSections = detail.body?.attempt?.sections ?? detail.body?.sections ?? []
    const readingOnly = detailSections.filter((item) => item.type === 'reading')
    const readingWithZh = readingOnly.filter((item) =>
      (item.paragraphs || []).some((paragraph) => (paragraph.zh || '').trim().length > 0),
    )
    check(
      '细读小节都有中文（含机器译）',
      readingOnly.length > 0 && readingWithZh.length === readingOnly.length,
      `${readingWithZh.length}/${readingOnly.length}`,
    )

    const clozeMatching = detailSections.filter((item) => ['cloze', 'matching'].includes(item.type))
    const partial = clozeMatching.filter((item) => {
      const paragraphs = item.paragraphs || []
      const filled = paragraphs.filter((paragraph) => (paragraph.zh || '').trim().length > 0).length
      return filled > 0 && filled < Math.ceil(paragraphs.length / 2)
    })
    check('选词与长篇没有「只翻半截」的节', partial.length === 0, `${partial.length} 节`)

    const mismatched = detailSections.filter((item) => {
      const paragraphs = item.paragraphs || []
      const withZh = paragraphs.filter((paragraph) => (paragraph.zh || '').trim().length > 0).length
      return withZh > paragraphs.length
    })
    check('译文条数不超过段落条数（防旧译文堆叠）', mismatched.length === 0, `${mismatched.length} 节`)

    const sentenceZh = detailSections.reduce(
      (total, item) =>
        total +
        (item.paragraphs || []).reduce(
          (inner, paragraph) =>
            inner + (paragraph.sentences || []).filter((sentence) => (sentence.zh || '').trim()).length,
          0,
        ),
      0,
    )
    check('句级中文数量充足', sentenceZh >= 30, `${sentenceZh} 句`)
  }

  /* 13b. 错题重做与订正（m07222-P2⑦） */
  group('13b. 错题重做')
  // 前面的组全是「按已知答案作答」，可能一条错题都没留下；
  // 这里故意把一整节都填 A，制造确定的错题，再验证订正流程。
  // 注意：POST /attempts 同卷同范围会「续用」上一次作答，而那一段本轮已经提交过，
  // 再 PUT 会 409、提交也只是空转 —— 必须换一张没动过的卷，才能造出确定的错题。
  const driftCandidates = (fullItems ?? [])
    .filter((item) => item.sectionCount === 7 && item.id !== target?.id)
    .map((item) => item.id)
    .slice(0, 5)
  let drillAttemptId = null
  for (const paperId of driftCandidates) {
    const driftAttempt = await request(base, '/attempts', {
      method: 'POST',
      body: { paperId, scope: 'reading' },
    })
    if (driftAttempt.status === 201 && driftAttempt.body?.resumed === false) {
      drillAttemptId = driftAttempt.body?.attemptId
      break
    }
  }
  check('建一次用于制造错题的尝试', Boolean(drillAttemptId), { candidates: driftCandidates.length })
  const drillDetail = await request(base, `/attempts/${drillAttemptId}`)
  const drillSections = drillDetail.body?.attempt?.sections ?? []
  // 恰好第一段是选词填空（无 A–D 选项），重做只出能点选的题，所以这里挑仔细阅读。
  const drillSection =
    drillSections.find((s) => s.type === 'reading' && (s.questions?.length ?? 0) > 0) ||
    drillSections.find((s) => (s.questions?.length ?? 0) > 0)
  let savedWrong = 0
  for (const question of drillSection?.questions ?? []) {
    const saved = await request(base, `/attempts/${drillAttemptId}/answers/${question.id}`, {
      method: 'PUT',
      body: { selected: 'A', uncertain: null, timeMs: 3000 },
    })
    if (saved.status === 200) savedWrong += 1
  }
  check('把整节都填成 A（用于制造错题）', savedWrong > 0, savedWrong)
  const driftSubmit = await request(base, `/attempts/${drillAttemptId}/sections/${drillSection?.id}/submit`, {
    method: 'POST',
  })
  eq('提交制造错题的小节', driftSubmit.status, 200)

  const seeded = await request(base, '/mistakes')
  const firstMistake = seeded.body?.items?.[0]
  check('错题清单里出现刚做错的题', Boolean(firstMistake), seeded.body?.total)

  if (firstMistake) {
    const drill = await request(base, '/mistakes/drill', { method: 'POST', body: { limit: 5 } })
    eq('POST /mistakes/drill 返回 200', drill.status, 200)
    const drillItems = drill.body?.items ?? []
    check(
      '重做组卷给出题面',
      drillItems.length > 0 && drillItems.every((item) => item.questionId && item.stem),
      drillItems.length,
    )
    check(
      '重做组卷不泄漏答案',
      drillItems.every((item) => item.answer === undefined && item.correctAnswer === undefined),
      Object.keys(drillItems[0] ?? {}),
    )
    check(
      '重做组卷带选项',
      drillItems.every((item) => Array.isArray(item.options) && item.options.length >= 2),
      drillItems[0]?.options?.length,
    )
    check(
      '重做组卷跳过没有选项的选词填空',
      drillItems.every((item) => item.sectionType !== 'cloze'),
      drillItems.map((item) => item.sectionType),
    )

    /* 错题册：按可复习单元聚合（小节 = 一个单元） */
    const units = await request(base, '/mistakes/units')
    eq('GET /mistakes/units 返回 200', units.status, 200)
    const unitList = units.body?.units ?? []
    check('复习册里有可复习单元', unitList.length > 0, units.body?.total)
    const unit = unitList[0]
    check(
      '单元带原文或音频之一',
      Boolean(
        (unit?.passage || '').length || (unit?.audioUrl || '').length || (unit?.paragraphs?.length ?? 0) > 0,
      ),
      {
        passage: unit?.passage?.length ?? 0,
        paragraphs: unit?.paragraphs?.length ?? 0,
        audio: Boolean(unit?.audioUrl),
      },
    )
    check(
      '单元内错题按题号升序且带答案',
      (unit?.questions ?? []).every(
        (q, index, list) => q.correctAnswer && (index === 0 || list[index - 1].no <= q.no),
      ),
      (unit?.questions ?? []).map((q) => q.no),
    )
    check('单元的待订正 = 总数 − 已掌握', unit.total === unit.todo + unit.mastered, {
      total: unit.total,
      todo: unit.todo,
      mastered: unit.mastered,
    })
    const scoped = await request(base, '/mistakes/drill', {
      method: 'POST',
      body: { sectionId: unit.sectionId, limit: 30 },
    })
    check(
      '整篇重做只出这一节的题',
      scoped.status === 200 &&
        (scoped.body?.items ?? []).length > 0 &&
        (scoped.body?.items ?? []).every((item) => item.sectionType === unit.sectionType),
      { status: scoped.status, n: (scoped.body?.items ?? []).length },
    )

    /* 笔记 / 收藏 / 掌握率（错题本-逐点对照 §3.2 §3.3） */
    const noteQuestionId = unit.questions[0]?.questionId
    const noteSaved = await request(base, `/mistakes/${noteQuestionId}/note`, {
      method: 'PATCH',
      body: { note: '  没看出 not until 倒装  ' },
    })
    eq('PATCH 笔记返回 200', noteSaved.status, 200)
    eq('笔记两端空格被去掉', noteSaved.body?.note, '没看出 not until 倒装')
    const noteTooLong = await request(base, `/mistakes/${noteQuestionId}/note`, {
      method: 'PATCH',
      body: { note: 'x'.repeat(501) },
    })
    eq('笔记超过 500 字被拒', noteTooLong.status, 400)

    const fav = await request(base, `/mistakes/${noteQuestionId}/favorite`, {
      method: 'POST',
      body: { favorite: true },
    })
    eq('收藏返回 200', fav.status, 200)
    eq('收藏状态回显 true', fav.body?.favorited, true)
    const favList = await request(base, '/mistakes?status=favorited')
    check(
      '按收藏筛选只出收藏过的题',
      (favList.body?.items ?? []).length > 0 &&
        (favList.body?.items ?? []).every((item) => item.favorited === true),
      (favList.body?.items ?? []).map((item) => item.favorited),
    )
    const unfav = await request(base, `/mistakes/${noteQuestionId}/favorite`, {
      method: 'POST',
      body: { favorite: false },
    })
    eq('取消收藏返回 200', unfav.body?.favorited, false)

    const stats = await request(base, '/mistakes/stats')
    eq('GET /mistakes/stats 返回 200', stats.status, 200)
    const stat = stats.body?.stats ?? {}
    check(
      '掌握率是 0–1 的小数',
      typeof stat.masteredRate === 'number' && stat.masteredRate >= 0 && stat.masteredRate <= 1,
      stat.masteredRate,
    )
    check(
      '统计三项自洽（total = mastered + todo）',
      stat.total === (stat.mastered ?? 0) + (stat.todo ?? 0),
      { total: stat.total, mastered: stat.mastered, todo: stat.todo },
    )
    check(
      '本周趋势是 7 天且带日期与计数',
      Array.isArray(stat.weekSeries) &&
        stat.weekSeries.length === 7 &&
        stat.weekSeries.every((point) => /^\d{4}-\d{2}-\d{2}$/.test(point.date) && typeof point.count === 'number'),
      stat.weekSeries?.map((point) => `${point.date}:${point.count}`),
    )
    check(
      '单元的掌握率与自身计数一致',
      unit.total > 0 && Math.abs((unit.masteredRate ?? 0) - unit.mastered / unit.total) < 1e-6,
      { rate: unit.masteredRate, mastered: unit.mastered, total: unit.total },
    )

    /* 自定义错题册：存筛选条件，不存题目 id（错题本-逐点对照 §3.1） */
    const created = await request(base, '/mistakes/collections', {
      method: 'POST',
      body: { title: '六级阅读 · 待订正', filter: { type: 'reading', status: 'todo' } },
    })
    eq('新建错题册返回 201', created.status, 201)
    const collectionId = created.body?.item?.id
    check('新建的册子带回命中数', typeof created.body?.item?.count === 'number', created.body?.item?.count)

    const sameFilter = await request(base, '/mistakes?type=reading&status=todo')
    eq('册子的命中数与同一筛选的清单一致', created.body?.item?.count, sameFilter.body?.total)

    const listed = await request(base, '/mistakes/collections')
    check(
      '册子列表里能查到刚建的这本',
      (listed.body?.items ?? []).some((item) => item.id === collectionId && item.title.includes('六级阅读')),
      (listed.body?.items ?? []).map((item) => item.title),
    )

    const renamed = await request(base, `/mistakes/collections/${collectionId}`, {
      method: 'PATCH',
      body: { title: '六级阅读 · 收藏题', filter: { type: 'reading', status: 'favorited' } },
    })
    eq('改册子返回 200', renamed.status, 200)
    eq('改名后标题更新', renamed.body?.item?.title, '六级阅读 · 收藏题')

    const byPaper = await request(base, `/mistakes?paper=${encodeURIComponent(unit === undefined ? '' : '')}`)
    eq('empty paper 参数不会报错', byPaper.status, 200)

    const scopedPaper = await request(base, `/mistakes?paper=${encodeURIComponent(firstMistake.paperId)}`)
    check(
      '按试卷筛选只出这一套',
      (scopedPaper.body?.items ?? []).every((item) => item.paperId === firstMistake.paperId),
      { n: (scopedPaper.body?.items ?? []).length },
    )

    const removed = await request(base, `/mistakes/collections/${collectionId}`, { method: 'DELETE' })
    eq('删册子返回 200', removed.status, 200)
    const afterDelete = await request(base, '/mistakes/collections')
    check(
      '删掉之后列表里没有了',
      !(afterDelete.body?.items ?? []).some((item) => item.id === collectionId),
      (afterDelete.body?.items ?? []).length,
    )

    const typed = await request(base, '/mistakes/drill', {
      method: 'POST',
      body: { type: 'reading', limit: 5 },
    })
    check(
      '按题型组卷只出该题型',
      (typed.body?.items ?? []).every((item) => item.sectionType === 'reading'),
      typed.body?.items?.map((item) => item.sectionType),
    )

    const wrongLetter = ['A', 'B', 'C', 'D'].find((letter) => letter !== firstMistake.correctAnswer) || 'B'
    const miss = await request(base, `/mistakes/${firstMistake.questionId}/check`, {
      method: 'POST',
      body: { selected: wrongLetter },
    })
    eq('错答判定返回 200', miss.status, 200)
    check(
      '错答判定给出正确答案与订正次数',
      miss.body?.verdict?.correct === false &&
        miss.body?.verdict?.answer === firstMistake.correctAnswer &&
        miss.body?.verdict?.retryCount >= 1,
      miss.body?.verdict,
    )
    check('订正后仍在待订正里', miss.body?.verdict?.mastered === false, miss.body?.verdict)

    const hit = await request(base, `/mistakes/${firstMistake.questionId}/check`, {
      method: 'POST',
      body: { selected: firstMistake.correctAnswer },
    })
    check('答对即标为掌握', hit.body?.verdict?.correct === true, hit.body?.verdict)

    const masteredList = await request(base, '/mistakes?status=mastered')
    check(
      '已掌握筛选能查到刚订正的题',
      (masteredList.body?.items ?? []).some(
        (item) => item.questionId === firstMistake.questionId && item.mastered,
      ),
      masteredList.body?.items?.length,
    )
    const todoList = await request(base, '/mistakes?status=todo')
    check(
      '待订正筛选不再包含该题',
      (todoList.body?.items ?? []).every((item) => item.questionId !== firstMistake.questionId),
      todoList.body?.items?.length,
    )

    const back = await request(base, `/mistakes/${firstMistake.questionId}/mastered`, {
      method: 'POST',
      body: { mastered: false },
    })
    eq('手动标回待订正返回 200', back.status, 200)
    check('标回后 mastered 为 false', back.body?.mastered === false, back.body)
  }

  /* 13c. 词典「一词一级」与到期复习的日配额 */
  group('13c. 词典与复习配额')

  const helloPage = await request(base, '/words/dict/entries?q=hello')
  const helloHit = (helloPage.body?.items ?? []).find((item) => item.headword === 'hello')
  check('hello 能查到（它只在词书里、不在 ECDICT 里）', Boolean(helloHit), helloHit)
  check(
    '每个词条都带等级',
    (helloPage.body?.items ?? []).every((item) => ['cet4', 'cet6', 'general'].includes(item.level)),
  )

  const abandon4 = await request(base, '/words/dict/entries?q=abandon&level=cet4')
  const abandonItem = (abandon4.body?.items ?? []).find((item) => item.headword === 'abandon')
  check('abandon 在四级里能查到', abandonItem?.level === 'cet4', abandonItem)
  const abandon6 = await request(base, '/words/dict/entries?q=abandon&level=cet6')
  check(
    '一词一级：四级词在六级筛选里查不到',
    (abandon6.body?.items ?? []).every((item) => item.headword !== 'abandon'),
    abandon6.body?.items?.map((item) => item.headword),
  )

  const reverseZh = await request(base, `/words/dict/entries?q=${encodeURIComponent('放弃')}`)
  check(
    '中文释义也能反查（放弃 → abandon）',
    (reverseZh.body?.items ?? []).some((item) => item.headword === 'abandon'),
    reverseZh.body?.items?.map((item) => item.headword)?.slice(0, 5),
  )
  const missDict = await request(base, '/words/dict/entries/not-a-real-headword')
  eq('词典里没有的词返回 404', missDict.status, 404)

  const quotaSession = (await request(base, '/words/session?limit=10')).body
  const quota = quotaSession?.quota
  check('背单词会话回传日配额', typeof quota?.cap === 'number' && quota.cap > 0, quota)
  check(
    '配额里的剩余数不超过上限',
    typeof quota?.remaining === 'number' && quota.remaining <= quota.cap,
    quota?.remaining,
  )
  const dashQuota = (await request(base, '/dashboard')).body?.dashboard?.reviewQuota
  check(
    '看板与背单词页用同一套配额口径',
    dashQuota?.cap === quota?.cap && typeof dashQuota?.deferred === 'number',
    dashQuota,
  )

  /* 14. 未登录访问控制 */
  group('14. 未登录')
  cookie = ''
  const anonDashboard = await request(base, '/dashboard')
  eq('未登录访问 /dashboard 返回 401', anonDashboard.status, 401)
  const anonSettings = await request(base, '/settings')
  eq('未登录访问 /settings 返回 401', anonSettings.status, 401)

  // 放在最后：导入会清空当前用户的课堂数据，前面组的断言已经跑完。
  group('15. 备份导出与导入')
  cookie = ''
  const freshGuest = await request(base, '/auth/guest', { method: 'POST' })
  eq('新建游客用于导入测试', freshGuest.status, 201)

  const importAttempt = await request(base, '/attempts', {
    method: 'POST',
    body: { paperId: 'cet6-2024-06-set-01', scope: 'reading' },
  })
  eq('导入前建一次作答', importAttempt.status, 201)
  const importAttemptId = importAttempt.body?.attemptId
  const importDetail = await request(base, `/attempts/${importAttemptId}`)
  const firstQuestion = importDetail.body?.attempt?.sections?.[0]?.questions?.[0]
  check('拿到第一道题', Boolean(firstQuestion?.id), firstQuestion?.id)
  const importAnswer = await request(base, `/attempts/${importAttemptId}/answers/${firstQuestion.id}`, {
    method: 'PUT',
    body: { selected: 'A' },
  })
  eq('导入前写一条答案', importAnswer.status, 200)
  const importNotebook = await request(base, '/notebook', {
    method: 'POST',
    body: { headword: 'abandon', contextEn: 'they abandon the plan' },
  })
  check('导入前加一个生词', [200, 201, 204].includes(importNotebook.status), importNotebook.status)

  const exported = await request(base, '/account/export')
  eq('导出备份', exported.status, 200)
  check(
    '备份标了来源与版本',
    exported.body?.app === 'english-school' && Number(exported.body?.version) === 1,
    exported.body?.version,
  )
  check(
    '备份里带作答记录',
    Array.isArray(exported.body?.attempts) && exported.body.attempts.length >= 1,
    exported.body?.attempts?.length,
  )
  check(
    '备份里带答案',
    Array.isArray(exported.body?.answers) && exported.body.answers.length >= 1,
    exported.body?.answers?.length,
  )
  check(
    '备份里带生词',
    Array.isArray(exported.body?.notebook) && exported.body.notebook.length >= 1,
    exported.body?.notebook?.length,
  )

  const imported = await request(base, '/account/import', { method: 'POST', body: exported.body })
  eq('导入备份', imported.status, 200)
  check('导入了作答记录', (imported.body?.imported?.attempts ?? 0) >= 1, imported.body?.imported?.attempts)
  check('导入了答案', (imported.body?.imported?.answers ?? 0) >= 1, imported.body?.imported?.answers)
  check('导入了生词', (imported.body?.imported?.notebook ?? 0) >= 1, imported.body?.imported?.notebook)
  check(
    '导入了复习排程',
    (imported.body?.imported?.wordReviews ?? 0) >= 1,
    imported.body?.imported?.wordReviews,
  )

  const afterImport = await request(base, '/attempts')
  check('导入后作答列表非空', (afterImport.body?.items?.length ?? 0) >= 1, afterImport.body?.items?.length)

  const badBackup = await request(base, '/account/import', {
    method: 'POST',
    body: { app: 'something-else', version: 1 },
  })
  eq('来源不符的备份被拒', badBackup.status, 400)

  // 11 MB 的请求体超过 express.json 的 10mb 上限，必须回 413 而不是 500：
  // 500 会让用户以为「服务器坏了」，而真正的原因是「文件太大」。
  const oversizedBody = await request(base, '/account/import', {
    method: 'POST',
    body: { app: 'english-school', version: 1, padding: 'x'.repeat(11 * 1024 * 1024) },
  })
  eq('超过 10 MB 的备份回 413', oversizedBody.status, 413)
  eq('413 的错误码可读', oversizedBody.body?.error?.code, 'PAYLOAD_TOO_LARGE')

  // 幂等键：同一个键第二次到达时不再写第二遍，而是回放第一次的结果。
  // 这正是「浏览器 15 秒超时、服务端其实已经提交，用户点重试」的场景。
  const idempotencyKey = `api-test-${Date.now()}`
  const firstImport = await request(base, '/account/import', {
    method: 'POST',
    body: exported.body,
    headers: { 'x-idempotency-key': idempotencyKey },
  })
  eq('带幂等键的第一次导入', firstImport.status, 200)
  const replayImport = await request(base, '/account/import', {
    method: 'POST',
    body: exported.body,
    headers: { 'x-idempotency-key': idempotencyKey },
  })
  eq('同一把键的第二次导入被回放', replayImport.status, 200)
  check('第二次明确标记 replayed', replayImport.body?.replayed === true, replayImport.body?.replayed)
  check(
    '回放的计数与第一次一致（没有写第二遍）',
    replayImport.body?.imported?.answers === firstImport.body?.imported?.answers,
    `${firstImport.body?.imported?.answers} vs ${replayImport.body?.imported?.answers}`,
  )
  /* 16. 传输层：压缩与缓存头 */
  group('16. 压缩与缓存头')
  const origin = base.replace(/\/api$/, '')
  const papersRaw = await fetch(`${base}/papers`, {
    headers: { cookie, 'accept-encoding': 'identity' },
  })
  const papersGzip = await fetch(`${base}/papers`, {
    headers: { cookie, 'accept-encoding': 'gzip' },
  })
  const rawBytes = Number(papersRaw.headers.get('content-length') || 0)
  eq('题库列表带 gzip 压缩', papersGzip.headers.get('content-encoding'), 'gzip')
  check(
    '压缩后确实更小',
    Number(papersGzip.headers.get('content-length') || 0) < rawBytes && rawBytes > 1024,
    `${rawBytes} → ${papersGzip.headers.get('content-length')}`,
  )
  eq('接口响应不被缓存', papersGzip.headers.get('cache-control'), 'no-store')
  const indexHtml = await fetch(`${origin}/`)
  eq('入口 HTML 走回源校验', indexHtml.headers.get('cache-control'), 'no-cache')
  const html = await indexHtml.text()
  const assetMatch = html.match(/\/assets\/[A-Za-z0-9._-]+\.js/)
  if (assetMatch) {
    const asset = await fetch(`${origin}${assetMatch[0]}`)
    check(
      '带 hash 的静态资源可长缓存',
      String(asset.headers.get('cache-control') || '').includes('immutable'),
      asset.headers.get('cache-control') || '(空)',
    )
    eq('静态资源同样走 gzip', asset.headers.get('content-encoding'), 'gzip')
  } else {
    note('入口 HTML 里没有 /assets/*.js，跳过静态资源缓存断言（先 npm run build）')
  }

  /* 17. 组卷 / 册子置顶 / 题干搜索 / 笔记密文 / 游客合并 */
  group('17. 组卷与错题册')
  const board = await request(base, '/papers/groups?level=cet6')
  eq('组卷接口返回 200', board.status, 200)
  const groupItems = board.body?.groups ?? []
  check('组卷单元非空', groupItems.length > 0, board.body?.total)
  const fullGroup = groupItems.find((item) => item.complete)
  check('存在七种题型齐全的组卷单元', Boolean(fullGroup), fullGroup?.key)
  check('完整单元题型数量足够', (fullGroup?.types?.length ?? 0) >= 6, fullGroup?.types?.join(','))

  // 造一条确定的错题：找一张没动过的卷，整节填 A 再提交。
  let probeAttemptId = null
  for (const paperId of (fullItems ?? []).slice(0, 6).map((item) => item.id)) {
    const created = await request(base, '/attempts', {
      method: 'POST',
      body: { paperId, scope: 'reading' },
    })
    if (created.status === 201 && created.body?.resumed === false) {
      probeAttemptId = created.body?.attemptId
      break
    }
  }
  check('建一次用于造错题的作答', Boolean(probeAttemptId), probeAttemptId)
  const probeDetail = await request(base, `/attempts/${probeAttemptId}`)
  const probeSections = probeDetail.body?.attempt?.sections ?? []
  const probeSection =
    probeSections.find((item) => item.type === 'reading' && (item.questions?.length ?? 0) > 0) ||
    probeSections.find((item) => (item.questions?.length ?? 0) > 0)
  for (const question of probeSection?.questions ?? []) {
    await request(base, `/attempts/${probeAttemptId}/answers/${question.id}`, {
      method: 'PUT',
      body: { selected: 'A', uncertain: null, timeMs: 2000 },
    })
  }
  await request(base, `/attempts/${probeAttemptId}/sections/${probeSection?.id}/submit`, {
    method: 'POST',
  })
  const afterProbe = await request(base, '/mistakes')
  const probeMistake = afterProbe.body?.items?.[0]
  check('造出了错题', Boolean(probeMistake), afterProbe.body?.total)

  if (probeMistake) {
    const stemWord = String(probeMistake.stem || '').split(/\s+/).find((word) => word.length >= 5)
    if (stemWord) {
      const hit = await request(base, `/mistakes?q=${encodeURIComponent(stemWord)}`)
      check('题干搜索能搜到', (hit.body?.items ?? []).length > 0, stemWord)
    }
    const miss = await request(base, '/mistakes?q=zzzznotaword')
    eq('题干搜索搜不到不存在的词', miss.body?.items?.length, 0)

    const noteText = '自己写的一句话：这题错在没看清否定'
    const savedNote = await request(base, `/mistakes/${probeMistake.questionId}/note`, {
      method: 'PATCH',
      body: { note: noteText },
    })
    eq('笔记写入回显一致', savedNote.body?.note, noteText)
    const reread = await request(base, '/mistakes')
    const rereadItem = (reread.body?.items ?? []).find(
      (item) => item.questionId === probeMistake.questionId,
    )
    eq('笔记读回来还是原文', rereadItem?.note, noteText)

    const Database = (await import('better-sqlite3')).default
    const raw = new Database(join(ROOT, TMP_DB_REL), { readonly: true })
    const stored = raw
      .prepare('SELECT note FROM mistake_marks WHERE question_id = ? LIMIT 1')
      .get(probeMistake.questionId)
    raw.close()
    check(
      '库里存的是密文',
      typeof stored?.note === 'string' && stored.note.startsWith('v1:'),
      String(stored?.note || '').slice(0, 16),
    )

    const fav = await request(base, `/mistakes/${probeMistake.questionId}/favorite`, {
      method: 'POST',
      body: { favorite: true },
    })
    eq('收藏标记写入成功', Boolean(fav.body?.favorited), fav.body?.favorited)
    const favList = await request(base, '/mistakes?status=favorited')
    check(
      '收藏筛选能筛出来',
      (favList.body?.items ?? []).some((item) => item.questionId === probeMistake.questionId),
      favList.body?.total,
    )
  }

  const madeCollection = await request(base, '/mistakes/collections', {
    method: 'POST',
    body: { title: '置顶测试册', filter: { status: 'todo' } },
  })
  eq('建册子返回 201', madeCollection.status, 201)
  const collectionId = madeCollection.body?.item?.id
  const pinned = await request(base, `/mistakes/collections/${collectionId}/pin`, {
    method: 'PATCH',
    body: { pinned: true },
  })
  eq('册子可以置顶', pinned.body?.item?.pinned, true)
  const listedCollections = await request(base, '/mistakes/collections')
  eq('置顶的册子排在最前', listedCollections.body?.items?.[0]?.id, collectionId)
  const unpinned = await request(base, `/mistakes/collections/${collectionId}/pin`, {
    method: 'PATCH',
    body: { pinned: false },
  })
  eq('置顶可以取消', unpinned.body?.item?.pinned, false)

  /* 游客登录后数据不丢 */
  const email = `probe-${Date.now()}@example.com`
  const registered = await request(base, '/auth/register', {
    method: 'POST',
    body: { email, password: 'probe-pass-123', nickname: '合并测试' },
  })
  eq('把当前游客升级成账号', registered.status, 201)

  const guestBoot = await fetch(`${base}/auth/guest`, { method: 'POST' })
  const guestCookie = String(guestBoot.headers.get('set-cookie') || '').split(';')[0]
  const guestPaperList = await (
    await fetch(`${base}/papers?scope=reading`, { headers: { cookie: guestCookie } })
  ).json()
  const guestPaper = (guestPaperList.items ?? []).find((item) => item.sectionCount >= 3)
  const guestAttempt = await (
    await fetch(`${base}/attempts`, {
      method: 'POST',
      headers: { cookie: guestCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ paperId: guestPaper?.id, scope: 'reading' }),
    })
  ).json()
  check('第二个游客能建作答', Boolean(guestAttempt.attemptId), guestAttempt.attemptId)
  const merged = await (
    await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { cookie: guestCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'probe-pass-123' }),
    })
  ).json()
  check('登录时把游客数据并进账号', Boolean(merged.merged), JSON.stringify(merged.merged))
  check(
    '并进来的作答数至少 1',
    Number(merged.merged?.attempts || 0) >= 1,
    merged.merged?.attempts,
  )

  // 历史记录的两条聚合以前是无条件全表 GROUP BY：谁的提交都算进来。值本身没错
  // （按 attempt_id 取值），但每次打开今日页都要扫全库。断言的是「值只来自本人」，
  // 顺带守住「以后改回全表也不会出现串号」。
  group('18. 历史记录只统计本人')
  const scopeSavedCookie = cookie
  const scopeBoot = await fetch(`${base}/auth/guest`, { method: 'POST' })
  const scopeCookie = (scopeBoot.headers.get('set-cookie') || '').split(';')[0]
  const scopePapers = await request(base, '/papers?scope=full')
  const scopePaper = (scopePapers.body?.items || [])[0]
  const scopeAttempt = await (
    await fetch(`${base}/attempts`, {
      method: 'POST',
      headers: { cookie: scopeCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ paperId: scopePaper?.id, scope: 'reading' }),
    })
  ).json()
  check('另一个游客也能建作答', Boolean(scopeAttempt.attemptId), scopeAttempt.attemptId)
  const scopeDetail = await (
    await fetch(`${base}/attempts/${scopeAttempt.attemptId}`, { headers: { cookie: scopeCookie } })
  ).json()
  const scopeTarget = (scopeDetail.attempt?.sections || []).find(
    (item) => !item.submitted && (item.questions || []).length > 0,
  )
  if (scopeTarget) {
    const scopeSubmit = await fetch(
      `${base}/attempts/${scopeAttempt.attemptId}/sections/${encodeURIComponent(scopeTarget.id)}/submit`,
      { method: 'POST', headers: { cookie: scopeCookie, 'content-type': 'application/json' }, body: '{}' },
    )
    eq('另一个游客提交一节', scopeSubmit.status, 200)
  } else {
    note('另一个游客没有可提交的小节', '跳过交叉污染断言')
  }

  cookie = scopeSavedCookie
  const scopeMine = await request(base, '/attempts')
  const scopeFirst = (scopeMine.body?.items || [])[0]
  check('本人历史记录不为空', Boolean(scopeFirst), scopeMine.body?.items?.length)
  if (scopeFirst) {
    const scopeMineDetail = await request(base, `/attempts/${scopeFirst.id}`)
    const scopeMineSubmitted = (scopeMineDetail.body?.attempt?.sections || []).filter((item) => item.submitted).length
    eq('submittedSections 只统计本人已提交的小节', scopeFirst.submittedSections, scopeMineSubmitted)
    const consistent = (scopeMine.body?.items || []).every(
      (item) => item.sectionCount === null || item.submittedSections <= item.sectionCount,
    )
    check('已提交小节数不超过总小节数', consistent, JSON.stringify(scopeFirst.sectionCount))
  }
  /* 19. 会话失效与跨站保护 */
  group('19. 会话失效与跨站保护')
  {
    const origin = base.replace(/\/api$/, '')
    const evil = await request(base, '/auth/guest', {
      method: 'POST',
      headers: { origin: 'http://evil.example' },
    })
    eq('跨站 Origin 被拒 403', evil.status, 403)
    eq('拒绝原因是 CROSS_ORIGIN', evil.body?.error?.code, 'CROSS_ORIGIN')

    const sameSite = await request(base, '/settings', {
      method: 'PUT',
      headers: { origin },
      body: { dailyGoal: 30 },
    })
    eq('同站 Origin 正常放行（200）', sameSite.status, 200)

    const fakeSite = await request(base, '/auth/guest', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    eq('Sec-Fetch-Site: cross-site 被拒 403', fakeSite.status, 403)

    const stale = cookie
    const killed = await request(base, '/auth/logout-all', { method: 'POST' })
    eq('POST /auth/logout-all 返回 204', killed.status, 204)
    const afterKill = await request(base, '/auth/me', { cookie: stale })
    eq('旧 cookie 已失效（me 返回 null）', afterKill.body?.user ?? null, null)
    eq('旧 cookie 调受保护接口 401', (await request(base, '/words/session', { cookie: stale })).status, 401)

    const fresh = await request(base, '/auth/guest', { method: 'POST' })
    eq('重新建立游客会话', fresh.status, 201)
  }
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
