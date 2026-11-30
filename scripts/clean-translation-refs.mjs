#!/usr/bin/env node
/**
 * 清掉参考译文里混进来的站点水印。
 *
 * 百分百英语导出的译文偶尔把「翻译要点解析：」「全真试题整理 · 答案解析 · 仅供学习参考」
 * 这类版式文字一起带了进来，直接显示会盖在译文末尾。这里按行剔除含这些标记的行，
 * 再把多余的连续空行压掉。
 *
 * 用法：node scripts/clean-translation-refs.mjs [--write]
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PAPERS = path.join(ROOT, 'data', 'seed', 'papers.json')
const write = process.argv.includes('--write')

const MARKS = ['翻译要点解析', '全真试题整理', '仅供学习参考', '答案解析', '参考答案与解析', '微信公众号', '更多资料']
const clean = (text) =>
  String(text)
    .split('\n')
    .filter((line) => !MARKS.some((mark) => line.includes(mark)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const papers = JSON.parse(fs.readFileSync(PAPERS, 'utf8'))
const changed = []
for (const paper of papers) {
  for (const section of paper.sections) {
    if (section.type !== 'translation') continue
    const reference = section.meta?.reference ?? ''
    const cleanedRef = clean(reference)
    if (cleanedRef !== String(reference).trim()) {
      section.meta = { ...(section.meta ?? {}), reference: cleanedRef }
      changed.push(`${paper.id} 译文 -${reference.length - cleanedRef.length} 字`)
    }
    const translation = section.translation ?? ''
    const cleanedTranslation = clean(translation)
    if (cleanedTranslation !== String(translation).trim()) {
      section.translation = cleanedTranslation
      changed.push(`${paper.id} translation 列 -${translation.length - cleanedTranslation.length} 字`)
    }
  }
}

console.log(changed.join('\n') || '没有需要清理的水印')
if (write && changed.length) {
  fs.copyFileSync(PAPERS, `${PAPERS}.bak-before-clean`)
  fs.writeFileSync(PAPERS, `${JSON.stringify(papers, null, 2)}\n`, 'utf8')
  console.log(`写回 ${path.relative(ROOT, PAPERS)}`)
}
