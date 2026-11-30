/**
 * 选词填空的句子翻译单独重做一遍：把空格 `__31__` 换成本题的正确选项词，
 * 模型才能翻出通顺的句子（否则「to __31__ their bonuses」会被翻成「把奖金赌上」）。
 *
 * 只在提交后才显示，所以用正确词填进去不会泄题。
 *
 *   node scripts/mt-translate-cloze.mjs           # 预演，只统计
 *   node scripts/mt-translate-cloze.mjs --write   # 翻并写回 zh-mt.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { env, pipeline } from '@huggingface/transformers'

const ROOT = process.cwd()
const SEED = path.join(ROOT, 'data', 'seed', 'papers.json')
const OUT = path.join(ROOT, 'data', 'seed', 'zh-mt.json')
const WRITE = process.argv.includes('--write')
const BATCH = 16

const GLOSSARY = [
  [/卡拉普查|卡普查|卡布查|卡普察/g, '验证码'],
  [/情报测试/g, '智力测试'],
  [/直言是一个总括术语/g, '方言是一个总括术语'],
  [/奢品公司/g, '奢侈品公司'],
]

const papers = JSON.parse(fs.readFileSync(SEED, 'utf8'))
const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {}

function clean(text) {
  let out = String(text || '').replace(/\s+/g, ' ').trim()
  const match = out.match(/^[\s\S]*?[。！？]/)
  if (match) out = match[0]
  for (const [pattern, replacement] of GLOSSARY) out = out.replace(pattern, replacement)
  out = out
    .replace(/([\u4e00-\u9fa5]),(?=[\u4e00-\u9fa5])/g, '$1，')
    .replace(/([\u4e00-\u9fa5])\.(?=\s|$)/g, '$1。')
    .replace(/([\u4e00-\u9fa5])\?/g, '$1？')
  const cjk = (out.match(/[\u4e00-\u9fa5]/g) || []).length
  if (cjk < 4 || cjk / Math.max(1, out.length) < 0.45) return ''
  if (/([\u4e00-\u9fa5]{2,6})\1{3,}/.test(out)) return ''
  return out
}

/**
 * 空格 N → 本题正确选项的原文词。
 *
 * 选词填空的选项不在 question.options 里（那里是空的），而是整节的 Word Bank：
 * section.meta.bank = [{ id: 'A', text: 'behavioural' }, …]，
 * question.answer 是字母，所以要用 bank 按字母反查。
 */
function fillBlanks(paragraph, questions, bank) {
  const byId = new Map((bank || []).map((item) => [String(item.id), String(item.text || '')]))
  return paragraph.replace(/_{2,}\s*(\d{1,2})\s*_{2,}/g, (whole, digits) => {
    const no = Number(digits)
    const question = questions.find((item) => Number(item.no) === no)
    const inline = question?.options?.find((item) => item.id === question.answer)?.text
    const fromBank = byId.get(String(question?.answer || ''))
    const word = inline || fromBank
    return word ? ` ${word} ` : ' '
  })
}

const jobs = []
for (const paper of papers) {
  for (const section of paper.sections || []) {
    if (section.type !== 'cloze') continue
    ;(section.paragraphs || []).forEach((paragraph, pi) => {
      ;(paragraph.sentences || []).forEach((sentence, si) => {
        const filled = fillBlanks(sentence.en, section.questions || [], section.meta?.bank).replace(/\s+/g, ' ').trim()
        if (filled.length < 8) return
        jobs.push({ sectionId: section.id, pi, si, en: filled })
      })
    })
  }
}

console.log(`选词填空待重译 ${jobs.length} 句`)
if (!WRITE) {
  console.log('样例：', jobs[0]?.en.slice(0, 120))
  process.exit(0)
}

env.allowRemoteModels = true
env.remoteHost = process.env.HF_ENDPOINT || 'https://hf-mirror.com'
const translator = await pipeline('translation', 'Xenova/opus-mt-en-zh', { quantized: true })

let kept = 0
let dropped = 0
for (let offset = 0; offset < jobs.length; offset += BATCH) {
  const batch = jobs.slice(offset, offset + BATCH)
  const output = await translator(batch.map((job) => job.en), { max_new_tokens: 128, num_beams: 1, no_repeat_ngram_size: 3 })
  const texts = Array.isArray(output) ? output : [output]
  batch.forEach((job, index) => {
    const zh = clean(texts[index]?.translation_text)
    if (!zh) {
      dropped += 1
      return
    }
    kept += 1
    const bucket = (existing[job.sectionId] ||= { sentences: {}, paragraphs: {} })
    bucket.sentences ||= {}
    bucket.sentences[job.pi] ||= {}
    bucket.sentences[job.pi][job.si] = zh
  })
  if ((offset / BATCH) % 10 === 0) console.log(`${offset + batch.length}/${jobs.length}`)
}

fs.writeFileSync(OUT, `${JSON.stringify(existing)}\n`)
console.log(`完成：保留 ${kept}、丢弃 ${dropped}`)
