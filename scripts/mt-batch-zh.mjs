#!/usr/bin/env node
/**
 * 批量版机器翻译：给「选词填空 / 长篇阅读」补中文（句级 + 段级）。
 *
 * 与 `mt-translate-reading.mjs` 的区别：那个是逐句调用模型，实测 1–4 句/秒；
 * 这里用 transformers.js 的 batch 推理（一次喂 N 句），CPU 上能到十几句/秒。
 * 原文被换掉的那批段落（在线题库覆盖 PDF 抽取版）用它重跑一遍。
 *
 *   node scripts/mt-batch-zh.mjs --limit 48      # 先跑 48 句看速度与质量
 *   node scripts/mt-batch-zh.mjs --apply         # 全量并写回 data/seed/papers.json
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const limitArg = args.indexOf('--limit')
const LIMIT = limitArg >= 0 ? Number(args[limitArg + 1]) || 0 : 0
const BATCH = 8

process.env.HF_ENDPOINT ||= 'https://hf-mirror.com'

const hasZh = (value) => typeof value === 'string' && value.trim().length > 0
const TYPES = new Set(['cloze', 'matching'])

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))

/** 收集待翻句子：句级优先，没有句子的段落整段翻。 */
function collect() {
  const jobs = []
  for (const paper of papers) {
    for (const section of paper.sections || []) {
      if (!TYPES.has(section.type)) continue
      ;(section.paragraphs || []).forEach((paragraph, pi) => {
        const sentences = paragraph.sentences || []
        if (sentences.length === 0) {
          if (!hasZh(paragraph.zh) && (paragraph.en || '').trim().length > 3) {
            jobs.push({ sectionId: section.id, pi, si: -1, en: paragraph.en })
          }
          return
        }
        sentences.forEach((sentence, si) => {
          if (hasZh(sentence.zh)) return
          const en = String(sentence.en || '').trim()
          if (en.length < 4) return
          jobs.push({ sectionId: section.id, pi, si, en })
        })
      })
    }
  }
  return jobs
}

const firstSentence = (text) => {
  const hit = text.match(/^[^。！？!?]+[。！？!?]?/)
  return hit ? hit[0].trim() : text
}

function tidy(text) {
  let out = String(text || '')
    .replace(/[\u200b-\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([，。、；：！？）】」])/g, '$1')
    .trim()
  if (!out) return ''
  out = firstSentence(out)
  const cjk = (out.match(/[\u4e00-\u9fa5]/g) || []).length
  if (cjk / out.length < 0.45) return ''
  if (/([\u4e00-\u9fa5]{2,6})\1{3,}/.test(out)) return ''
  if (out.length < 6) return ''
  return out
}

const jobs = collect()
console.log(`待翻 ${jobs.length} 条${LIMIT ? `，本次只做 ${LIMIT} 条` : ''}`)

if (!jobs.length) process.exit(0)

const targets = LIMIT ? jobs.slice(0, LIMIT) : jobs

const { pipeline } = await import('@huggingface/transformers')
const translator = await pipeline('translation', 'Xenova/opus-mt-en-zh')

const out = new Map()
const started = Date.now()
for (let i = 0; i < targets.length; i += BATCH) {
  const chunk = targets.slice(i, i + BATCH)
  const results = await translator(
    chunk.map((job) => job.en),
    { batch_size: BATCH, max_new_tokens: 160 },
  )
  results.forEach((result, index) => {
    out.set(`${chunk[index].sectionId}|${chunk[index].pi}|${chunk[index].si}`, tidy(result.translation_text))
  })
  const done = Math.min(i + BATCH, targets.length)
  if (done % 120 === 0 || done === targets.length) {
    const rate = done / ((Date.now() - started) / 1000)
    console.log(`${done}/${targets.length} · ${rate.toFixed(1)} 句/秒`)
  }
}

const dropped = [...out.values()].filter((value) => !value).length
console.log(`翻完：保留 ${out.size - dropped}、丢弃 ${dropped}`)

if (flag('apply')) {
  let filled = 0
  for (const paper of papers) {
    for (const section of paper.sections || []) {
      if (!TYPES.has(section.type)) continue
      ;(section.paragraphs || []).forEach((paragraph, pi) => {
        const sentences = paragraph.sentences || []
        sentences.forEach((sentence, si) => {
          const zh = out.get(`${section.id}|${pi}|${si}`)
          if (zh && !hasZh(sentence.zh)) {
            sentence.zh = zh
            sentence.zhSource = 'mt'
            filled += 1
          }
        })
        if (!hasZh(paragraph.zh)) {
          const whole = out.get(`${section.id}|${pi}|-1`)
          const joined = sentences.length > 0 && sentences.every((item) => hasZh(item.zh))
            ? sentences.map((item) => item.zh).join(' ')
            : ''
          const finalText = whole || tidy(joined)
          if (finalText) {
            paragraph.zh = finalText
            paragraph.zhSource = 'mt'
            filled += 1
          }
        }
      })
    }
  }
  fs.writeFileSync(SEED, JSON.stringify(papers, null, 2) + '\n')
  console.log(`已写回种子：${filled} 条中文`)
}

