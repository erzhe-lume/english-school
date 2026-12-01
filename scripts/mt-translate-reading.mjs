/**
 * 用本机 transformers.js（Marian opus-mt-en-zh，CPU 推理）给阅读类小节补机器译。
 *
 * 为什么是机器译而不是人工译：128 套里只有 54 节有整篇中文（源侧给的），
 * 剩下四百多节、约 7k 句没有译文。这里批量翻一遍，统一打在 `zhSource: 'mt'`，
 * 前端会标「机器译」，不会冒充人工译文。
 *
 * 模型的两个已知毛病与对策：
 *   1. 有时会在正确译文后面继续吐无关内容（重复、串语言）→ 只取第一句（到第一个句末标点）。
 *   2. 专有名词直译得离谱（Captcha → 卡普查）→ 用 GLOSSARY 做一遍术语订正。
 *
 *   node scripts/mt-translate-reading.mjs --limit 40     # 先试 40 句看质量
 *   node scripts/mt-translate-reading.mjs                # 全量，断点续跑
 *   node scripts/mt-translate-reading.mjs --apply        # 翻译结果写回种子
 */
import fs from 'node:fs'
import path from 'node:path'
import { env, pipeline } from '@huggingface/transformers'

const ROOT = process.cwd()
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const OUT = path.join(ROOT, process.env.MT_OUT || path.join('data', 'seed', 'zh-mt.json'))
const BATCH = Number(process.env.MT_BATCH || 16)
const LANGS = new Set(['reading', 'cloze', 'matching'])

/** 术语订正：只在机器译里做，人工译文不动。 */
const GLOSSARY = [
  [/卡普查|卡布查|卡普察|卡普查验证|验证码验证/g, '验证码'],
  [/情报测试/g, '智力测试'],
  [/情报的测试/g, '智力测试'],
  [/豪姆/g, '胡姆'],
  [/奢品公司/g, '奢侈品公司'],
  [/数码科技/g, '数字技术'],
  [/州立议会/g, '州议会'],
]

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const FORCE_MT = args.includes('--force-mt')
/** 分片：--shard 0/2 只翻 hash(section) % 2 === 0 的节，多个进程可并行跑同一份缓存。 */
const SHARD = (() => {
  const index = args.indexOf('--shard')
  if (index < 0) return null
  const [i, n] = String(args[index + 1] || '').split('/').map(Number)
  return Number.isFinite(i) && Number.isFinite(n) && n > 0 && i >= 0 && i < n ? { i, n } : null
})()
const shardOf = (id) => {
  let sum = 0
  for (const ch of id) sum = (sum * 31 + ch.charCodeAt(0)) % 100003
  return sum
}
const RETRY_EMPTY = args.includes('--retry-empty')
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {}

const hasZh = (input) => typeof input === 'string' && input.trim().length > 0

/** Marian 输出的中文用半角标点，混排很别扭。 */
function tidyZh(text) {
  return text
    .replace(/([\u4e00-\u9fa5])\s*,(?=\s*[\u4e00-\u9fa5])/g, '$1，')
    .replace(/([\u4e00-\u9fa5])\s*;(?=\s*[\u4e00-\u9fa5])/g, '$1；')
    .replace(/([\u4e00-\u9fa5])\.(?=\s|$)/g, '$1。')
    .replace(/([\u4e00-\u9fa5]);/g, '$1；')
    .replace(/([\u4e00-\u9fa5])\?/g, '$1？')
    .replace(/([\u4e00-\u9fa5])!/g, '$1！')
    .replace(/([\u4e00-\u9fa5])\(/g, '$1（')
    .replace(/\)(?=[\u4e00-\u9fa5])/g, '）')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 只取第一句：opus-mt 常在正确译文后面继续瞎编。 */
function firstSentence(text) {
  const match = text.match(/^[\s\S]*?[。！？]/)
  const head = match ? match[0] : text
  return head.trim()
}

/**
 * 清洗一条模型输出。返回空串表示这条译文不可用（宁可留空，也不给学生看乱码）。
 */
function clean(text) {
  let out = tidyZh(String(text || ''))
  if (!out) return ''
  out = firstSentence(out)
  for (const [pattern, replacement] of GLOSSARY) out = out.replace(pattern, replacement)
  // 汉字占比太低，说明模型串了语言或吐了英文残句。
  const cjk = (out.match(/[\u4e00-\u9fa5]/g) || []).length
  if (cjk < 4) return ''
  if (cjk / out.length < 0.45) return ''
  // 明显重复（同一片段连续 3 次以上）。
  if (/([\u4e00-\u9fa5]{2,6})\1{3,}/.test(out)) return ''
  if (out.length < 6) return ''
  return out
}

/**
 * 长句切片：Marian 在 200 字符以上的句子容易漏译后半段。
 * 按 ; / , 切成不超过 180 字符的片段逐段翻译，再拼回去。
 */
function chunk(text, limit = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return [clean]
  const parts = []
  let rest = clean
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    const cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(', '), window.lastIndexOf('. '))
    const at = cut > 60 ? cut + 1 : limit
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

/**
 * 模型读不懂的下划线占位符，去掉下划线只留数字。
 * 选词填空的正文里空格是裸题号（26–35），不抹掉模型会翻成「26 项提案」。
 */
function prepareEnglish(text, type) {
  let out = String(text || '')
    // 空格标记（__26__）模型会把数字当数量词，翻出来全是「26 项提案」，直接抹掉最稳。
    .replace(/_{2,}\s*\d{1,2}\s*_{2,}/g, ' ')
    .replace(/_{2,}/g, ' ')
  if (type === 'cloze') out = out.replace(/(^|\s)(2[6-9]|3[0-5])(?=\s|[.,;:]|$)/g, ' ')
  return out.replace(/\s+/g, ' ').trim()
}

function collect() {
  const jobs = []
  // 上一轮被判「质量不合格」的句子存成空串，默认跳过；--retry-empty 允许再试一次。
  if (RETRY_EMPTY) {
    for (const bucket of Object.values(existing)) {
      for (const [pi, row] of Object.entries(bucket.sentences || {})) {
        for (const [si, value] of Object.entries(row)) {
          if (value === '') delete bucket.sentences[pi][si]
        }
        void pi
      }
      for (const [pi, value] of Object.entries(bucket.paragraphs || {})) {
        if (value === '') delete bucket.paragraphs[pi]
      }
    }
  }
  for (const paper of papers) {
    for (const section of paper.sections || []) {
      if (!LANGS.has(section.type)) continue
      if (SHARD && shardOf(section.id) % SHARD.n !== SHARD.i) continue
      const bucket = (existing[section.id] ||= { sentences: {}, paragraphs: {} })
      bucket.sentences ||= {}
      bucket.paragraphs ||= {}
      ;(section.paragraphs || []).forEach((paragraph, pi) => {
        const sentences = paragraph.sentences || []
        if (sentences.length === 0) {
          if (!hasZh(paragraph.zh) && hasZh(paragraph.en) && typeof bucket.paragraphs[pi] !== 'string') {
            jobs.push({ sectionId: section.id, pi, si: -1, en: prepareEnglish(paragraph.en, section.type), whole: true })
          }
          return
        }
        sentences.forEach((sentence, si) => {
          if (hasZh(sentence.zh)) return
          const done = bucket.sentences[pi]?.[si]
          // 空串是「试过但质量不合格」的标记，不再重试。
          if (typeof done === 'string') return
          const en = prepareEnglish(sentence.en, section.type)
          if (en.length < 4) return
          jobs.push({ sectionId: section.id, pi, si, en, whole: false })
        })
      })
    }
  }
  return jobs
}

function save() {
  fs.writeFileSync(OUT, `${JSON.stringify(existing)}\n`)
}

if (flag('apply')) {
  let filledSentences = 0
  let filledParagraphs = 0
  let sections = 0
  for (const paper of papers) {
    for (const section of paper.sections || []) {
      const bucket = existing[section.id]
      if (!bucket) continue
      let touched = false
      ;(section.paragraphs || []).forEach((paragraph, pi) => {
        const sentences = paragraph.sentences || []
        sentences.forEach((sentence, si) => {
          const zh = clean(bucket.sentences?.[pi]?.[si] || '')
          const canReplace = !hasZh(sentence.zh) || (FORCE_MT && sentence.zhSource === 'mt')
          if (canReplace && zh) {
            sentence.zh = zh
            sentence.zhSource = 'mt'
            filledSentences += 1
            touched = true
          }
        })
        if (!hasZh(paragraph.zh)) {
          const own = clean(typeof bucket.paragraphs?.[pi] === 'string' ? bucket.paragraphs[pi] : '')
          // 全部句子都有译文才拼整段；否则只要覆盖到七成就拼上，并在末尾标省略号，
          // 免得一两句被判废就让整段连机器译都没有。
          const translated = sentences.filter((item) => hasZh(item.zh))
          const coverage = sentences.length > 0 ? translated.length / sentences.length : 0
          const joined = sentences.length > 0 && coverage >= 0.7
            ? translated.map((item) => item.zh).join(' ') + (translated.length === sentences.length ? '' : ' …')
            : ''
          const finalText = own || joined
          if (finalText) {
            paragraph.zh = finalText
            paragraph.zhSource = 'mt'
            filledParagraphs += 1
            touched = true
          }
        }
      })
      if (touched) sections += 1
    }
  }
  fs.writeFileSync(SEED, `${JSON.stringify(papers, null, 2)}\n`)
  console.log(`已写回种子：句子 ${filledSentences} 条、段落 ${filledParagraphs} 段、涉及 ${sections} 节`)
  process.exit(0)
}

const jobs = collect()
const limit = Number(value('limit', '0')) || 0
const slice = limit > 0 ? jobs.slice(0, limit) : jobs
console.log(`待翻 ${jobs.length} 句，本次处理 ${slice.length} 句`)

if (slice.length === 0) {
  save()
  console.log('没有需要翻译的句子了')
  process.exit(0)
}

env.allowRemoteModels = true
env.remoteHost = process.env.HF_ENDPOINT || 'https://hf-mirror.com'
console.log(`模型源：${env.remoteHost}${SHARD ? ` · 分片 ${SHARD.i}/${SHARD.n}` : ''} · batch ${BATCH}`)

const startedAt = Date.now()
const translator = await pipeline('translation', 'Xenova/opus-mt-en-zh', { quantized: true })
console.log(`模型已载入，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`)

const options = { max_new_tokens: 128, num_beams: 1, no_repeat_ngram_size: 3 }
let done = 0
let kept = 0
let dropped = 0

// 先把每个 job 切成片段，逐段翻，再按 job 拼回去 —— 长句整段翻会漏掉后半句。
const parts = []
slice.forEach((job, jobIndex) => {
  for (const piece of chunk(job.en)) parts.push({ jobIndex, text: piece })
})
const collected = new Map()
const partsStartedAt = Date.now()
for (let offset = 0; offset < parts.length; offset += BATCH) {
  const batch = parts.slice(offset, offset + BATCH)
  const output = await translator(batch.map((part) => part.text), options)
  const texts = Array.isArray(output) ? output : [output]
  batch.forEach((part, index) => {
    // 片段先原样拼，整句拼完再做一次 clean（短片段单独校验会被误判成「汉字太少」）
    const piece = String(texts[index]?.translation_text || '').trim()
    if (!piece) return
    collected.set(part.jobIndex, `${collected.get(part.jobIndex) || ''} ${piece}`.trim())
  })
  if ((offset / BATCH) % 20 === 19) {
    for (const [jobIndex, text] of collected) {
      const job = slice[jobIndex]
      if (!job) continue
      const zh = clean(text)
      const bucket = (existing[job.sectionId] ||= { sentences: {}, paragraphs: {} })
      if (job.whole) {
        bucket.paragraphs ||= {}
        bucket.paragraphs[job.pi] = zh
      } else {
        bucket.sentences ||= {}
        bucket.sentences[job.pi] ||= {}
        bucket.sentences[job.pi][job.si] = zh
      }
    }
    save()
  }
  const finishedParts = Math.min(offset + BATCH, parts.length)
  if ((offset / BATCH) % 20 === 19 || finishedParts === parts.length) {
    const seconds = (Date.now() - partsStartedAt) / 1000
    const speed = finishedParts / Math.max(0.01, seconds)
    console.log(`片段 ${finishedParts}/${parts.length} · ${speed.toFixed(2)} 片/秒 · 预计还要 ${Math.round((parts.length - finishedParts) / Math.max(0.01, speed) / 60)} 分钟`)
  }
}

for (let offset = 0; offset < slice.length; offset += BATCH) {
  const batch = slice.slice(offset, offset + BATCH)
  batch.forEach((job, index) => {
    const globalIndex = offset + index
    const zh = clean(collected.get(globalIndex) || '')
    if (zh) kept += 1
    else dropped += 1
    const bucket = existing[job.sectionId] ||= { sentences: {}, paragraphs: {} }
    if (job.whole) {
      bucket.paragraphs ||= {}
      bucket.paragraphs[job.pi] = zh
    } else {
      bucket.sentences ||= {}
      bucket.sentences[job.pi] ||= {}
      bucket.sentences[job.pi][job.si] = zh
    }
  })
  done += batch.length
  if (done % 160 === 0 || done === slice.length) {
    const elapsed = (Date.now() - startedAt) / 1000
    const speed = done / elapsed
    const left = (slice.length - done) / Math.max(0.01, speed)
    save()
    console.log(`${done}/${slice.length} 句 · ${speed.toFixed(2)} 句/秒 · 预计还要 ${Math.round(left / 60)} 分钟 · 丢弃 ${dropped}`)
  }
}

save()
console.log(`完成：本次 ${done} 句（保留 ${kept}、丢弃 ${dropped}），文件 ${fs.statSync(OUT).size} 字节`)
