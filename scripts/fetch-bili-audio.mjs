#!/usr/bin/env node
// 从 B 站补听力音频。
//
// 背景：题库里有一部分卷子只有题干和答案、没有随附音频（新接入的 CET46-Resources
// 整套仓库就不带音频）。B 站上有大量「XX 年 X 月六级听力第 N 套」的整段录音，
// 可以直接取 DASH 的音频流，转成 128k mp3 放进 data/audio。
//
// 用法：
//   node scripts/fetch-bili-audio.mjs --paper cet6-2016-06-set-01 --query "2016年6月六级听力第一套"
//   node scripts/fetch-bili-audio.mjs --paper cet6-2016-06-set-01 --bvid BV1xxxxxxxxx
//   node scripts/fetch-bili-audio.mjs --paper cet6-2016-06-set-01 --query "..." --pick 2 --apply
//
// 默认只搜索 + 下载 + 校验时长，不写 seed；加 --apply 才会把 audioFile 写回
// data/seed/papers.json（之后仍需 npm run seed 落库）。
// 加 --list 只列搜索结果，不下载。

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const AUDIO_DIR = path.resolve(process.env.AUDIO_DIR || path.join(ROOT, 'data/audio'))
const SEED = path.join(ROOT, 'data/seed/papers.json')
const INVENTORY = path.join(AUDIO_DIR, 'inventory.json')
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`)
  if (index < 0 || index === args.length - 1) return fallback
  return args[index + 1]
}

const paperId = option('paper')
const bvidArg = option('bvid')
const query = option('query')
const pickIndex = Number(option('pick', '1'))
const apply = flag('apply')
const listOnly = flag('list')
const minMinutes = Number(option('min-minutes', '18'))
const maxMinutes = Number(option('max-minutes', '40'))

if (!paperId) {
  console.error('[fatal] 缺少 --paper（例如 cet6-2016-06-set-01）')
  process.exit(2)
}
if (!bvidArg && !query) {
  console.error('[fatal] 用 --bvid 指定视频，或用 --query 搜索')
  process.exit(2)
}

// bilibili 的搜索接口会给「没有 buvid3 cookie 的裸请求」返回 412（HTML 拦截页），
// 带上一个随机 buvid3 就够过这一层；真正需要登录的是高清流（fnval 高码率）。
const BUV_ONE = Math.random().toString(16).slice(2, 10).toUpperCase()
const BUV_TWO = Math.random().toString(16).slice(2, 10).toUpperCase()
const BILI_HEADERS = {
  'user-agent': UA,
  referer: 'https://www.bilibili.com/',
  cookie: `buvid3=${BUV_ONE}-${BUV_TWO}-4${BUV_ONE.slice(0, 4)}-9${BUV_TWO.slice(0, 8)}infoc; b_nut=${Date.now()}`,
}

async function getJson(url) {
  const res = await fetch(url, { headers: BILI_HEADERS })
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`不是 JSON（${res.status}）：${text.slice(0, 120)}`)
  }
}

// 搜索接口不需要登录；wbi 版有签名校验，普通版直接可用。
async function searchVideos(keyword) {
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page=1`
  const json = await getJson(url)
  if (json.code !== 0) throw new Error(`搜索失败：${json.code} ${json.message}`)
  return (json.data?.result || []).map((item) => ({
    bvid: item.bvid,
    title: (item.title || '').replace(/<[^>]+>/g, ''),
    duration: item.duration,
    author: item.author,
    play: item.play,
  }))
}

function pickAudioStream(dash) {
  const audios = dash?.audio || []
  if (!audios.length) return null
  // 30280 是最高码率（通常 192k），30232 次之，30216 最低。
  const rank = (stream) => (stream.id === 30280 ? 3 : stream.id === 30232 ? 2 : 1)
  return [...audios].sort((a, b) => rank(b) - rank(a) || b.bandwidth - a.bandwidth)[0]
}

async function download(url, target) {
  const res = await fetch(url, { headers: BILI_HEADERS })
  if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`)
  const buffer = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(target, buffer)
  return buffer.length
}

function probeMs(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
    encoding: 'utf8',
  }).trim()
  return Math.round(Number(out) * 1000)
}

function toMp3(input, output) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', input, '-vn', '-ac', '2', '-ar', '44100', '-b:a', '128k', output])
}

const mmss = (ms) => {
  const total = Math.round(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const target = path.join(AUDIO_DIR, `${paperId}.mp3`)
if (!listOnly && fs.existsSync(target) && !flag('force')) {
  console.log(`[skip] 已存在 ${path.basename(target)}（${mmss(probeMs(target))}），只走 --apply 写回流程`)
  if (!apply) process.exit(0)
  applyToSeed(path.basename(target))
  process.exit(0)
}

let chosen = null
if (bvidArg) {
  chosen = { bvid: bvidArg, title: '(直接指定)', duration: '' }
} else {
  const hits = await searchVideos(query)
  if (!hits.length) {
    console.error(`[fatal] 搜索「${query}」没有结果`)
    process.exit(2)
  }
  console.log(`搜索「${query}」命中 ${hits.length} 条：`)
  hits.slice(0, 10).forEach((hit, index) => {
    console.log(`  ${index + 1}. ${hit.bvid}  ${hit.duration.padStart(6)}  ${hit.title.slice(0, 52)}`)
  })
  if (listOnly) process.exit(0)
  chosen = hits[pickIndex - 1]
  if (!chosen) {
    console.error(`[fatal] --pick ${pickIndex} 超出范围（共 ${hits.length} 条）`)
    process.exit(2)
  }
}

const view = await getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${chosen.bvid}`)
if (view.code !== 0) {
  console.error(`[fatal] 取视频信息失败：${view.code} ${view.message}`)
  process.exit(2)
}
const { cid, title, pages } = view.data
console.log(`[bili] ${chosen.bvid} ${title}`)

// 只靠时长闸门不够：搜「2026年6月四级听力第三套」会命中「2026高考俄语听力音频」，
// 搜「六级第三套」会命中「第二套」。下载前先按标题核对级别与套号，再排除讲解/外语类。
function assertTitleMatches(realTitle) {
  if (flag('force-title')) return
  const levelTags = paperId.startsWith('cet6') ? ['六级', 'CET6', 'cet6', 'CET-6'] : ['四级', 'CET4', 'cet4', 'CET-4']
  const setNo = Number((paperId.match(/-set-0?(\d)/) || [])[1] || 0)
  const numerals = ['一', '二', '三', '四', '五', '六']
  const setTags = setNo
    ? [`第${numerals[setNo - 1]}套`, `第${setNo}套`, `第${setNo} 套`, `${setNo}套`]
    : ['套']
  const blocked = ['讲解', '课程', '技巧', '急救', '特训', '提分', '俄语', '日语', '德语', '法语', '高考', '考研', '写作', '翻译']
  const levelOk = levelTags.some((tag) => realTitle.includes(tag))
  const setOk = setTags.some((tag) => realTitle.includes(tag))
  const bad = blocked.find((word) => realTitle.includes(word))
  if (levelOk && setOk && !bad) return
  console.error(
    `[fatal] 标题与 ${paperId} 不匹配（级别${levelOk ? '✓' : '✗'} 套号${setOk ? '✓' : '✗'}${bad ? ` 命中排除词「${bad}」` : ''}）：${realTitle}\n` +
      '        换一条（--pick N / --bvid），或确认无误后加 --force-title 跳过本检查。',
  )
  process.exit(4)
}

assertTitleMatches(title)
if (pages?.length > 1) console.log(`[bili] 该稿件有 ${pages.length} 个分 P，只用第一个（P1）`)

const play = await getJson(
  `https://api.bilibili.com/x/player/playurl?bvid=${chosen.bvid}&cid=${cid}&fnval=16&fourk=1`,
)
if (play.code !== 0) {
  console.error(`[fatal] 取播放地址失败：${play.code} ${play.message}（可能需要登录或大会员）`)
  process.exit(2)
}
const stream = pickAudioStream(play.data?.dash)
if (!stream) {
  console.error('[fatal] 这条稿件没有 DASH 音频流')
  process.exit(2)
}
console.log(`[bili] 音频流 ${stream.id} 码率 ${Math.round(stream.bandwidth / 1000)}kbps`)

const tempDir = path.join(ROOT, '.tmp', 'bili-audio')
fs.mkdirSync(tempDir, { recursive: true })
const raw = path.join(tempDir, `${paperId}-${chosen.bvid}.m4a`)
const bytes = await download(stream.baseUrl || stream.base_url, raw)
const rawMs = probeMs(raw)
console.log(`[bili] 下载 ${(bytes / 1024 / 1024).toFixed(1)}MB，时长 ${mmss(rawMs)}`)

const minutes = rawMs / 60000
if (minutes < minMinutes || minutes > maxMinutes) {
  console.error(
    `[fatal] 时长 ${minutes.toFixed(1)} 分钟不在 ${minMinutes}–${maxMinutes} 分钟范围内——` +
      '很可能下成讲解视频或别的场次，没有写入 dist。换一条（--pick）或调整阈值。',
  )
  process.exit(3)
}

fs.mkdirSync(AUDIO_DIR, { recursive: true })
toMp3(raw, target)
const finalMs = probeMs(target)
console.log(`[ok  ] ${path.relative(ROOT, target)}  ${(fs.statSync(target).size / 1024 / 1024).toFixed(1)}MB  ${mmss(finalMs)}`)

// inventory：把来源记下来（谁上传的、哪个视频），以后复核有据可查。
if (fs.existsSync(INVENTORY)) {
  const inventory = JSON.parse(fs.readFileSync(INVENTORY, 'utf8'))
  const items = (inventory.items || []).filter((item) => item.file !== path.basename(target))
  items.push({
    file: path.basename(target),
    level: paperId.startsWith('cet4') ? 'cet4' : 'cet6',
    paperId,
    bytes: fs.statSync(target).size,
    source: 'web',
    bvid: chosen.bvid,
    title,
    durationMs: finalMs,
  })
  items.sort((a, b) => a.file.localeCompare(b.file))
  fs.writeFileSync(
    INVENTORY,
    `${JSON.stringify({ ...inventory, count: items.length, uniqueCount: items.length, duplicates: [], items }, null, 2)}\n`,
  )
  console.log(`[ok  ] 更新 ${path.relative(ROOT, INVENTORY)}`)
}

if (!apply) {
  console.log('\n下一步：把下面这段写进 data/seed/papers.json 对应卷的 listening 节，再 npm run seed')
  console.log(`  audioFile: "${path.basename(target)}"`)
  console.log('（或者加 --apply 让脚本自己写）')
  process.exit(0)
}

function applyToSeed(fileName) {
  const seedData = JSON.parse(fs.readFileSync(SEED, 'utf8'))
  const target0 = seedData.find((item) => item.id === paperId)
  if (!target0) {
    console.error(`[fatal] data/seed/papers.json 里没有 ${paperId}，先 npm run seed:cet46`)
    process.exit(2)
  }
  const sections0 = (target0.sections || []).filter((section) => section.type === 'listening')
  if (!sections0.length) {
    console.error(`[fatal] ${paperId} 没有 listening 节`)
    process.exit(2)
  }
  for (const section of sections0) section.audioFile = fileName
  fs.writeFileSync(SEED, `${JSON.stringify(seedData, null, 2)}\n`)
  console.log(`[ok  ] 已写回 ${path.relative(ROOT, SEED)}（${sections0.length} 个 listening 节）`)
  console.log('下一步：npm run seed')
}

const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const paper = seed.find((item) => item.id === paperId)
if (!paper) {
  console.error(`[fatal] data/seed/papers.json 里没有 ${paperId}，先 npm run seed:cet46`)
  process.exit(2)
}
const listening = (paper.sections || []).filter((section) => section.type === 'listening')
if (!listening.length) {
  console.error(`[fatal] ${paperId} 没有 listening 节`)
  process.exit(2)
}
for (const section of listening) section.audioFile = path.basename(target)
fs.writeFileSync(SEED, `${JSON.stringify(seed, null, 2)}\n`)
console.log(`[ok  ] 已写回 ${path.relative(ROOT, SEED)}（${listening.length} 个 listening 节）`)
console.log('下一步：npm run seed')
