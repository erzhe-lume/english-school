#!/usr/bin/env node
/**
 * 下载「百分百英语」（baifenbai.xyz）的题库静态数据。
 *
 * 站点把题库以几个大 JS 数组的形式发布（文件头自述「数据来源：过级鸭导出」），
 * 直接 fetch 就能拿到，不需要登录：
 *   data/cet_listening_bank.js  四六级听力：128 套 / 960 题 / 答案 + 中文解析 + 中英对照原文
 *   data/cet_readings.js        四六级仔细阅读：128 套 / 256 篇 / 1280 题 / 答案
 *   data/readings.js            考研阅读（本项目不用，留作以后）
 *   data/gaokao_readings.js     高考阅读（同上）
 *
 * 落盘到 data/source/online-bank/（.gitignore 忽略，体积约 10MB），
 * 然后由 scripts/import-baifenbai.mjs 并进种子。
 *
 * 用法：node scripts/fetch-baifenbai.mjs [--force]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'data', 'source', 'online-bank')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FILES = [
  ['cet_listening_bank.js', '四六级听力题库（128 套 / 960 题 / 答案 + 中文解析 + 中英对照原文）'],
  ['cet_readings.js', '四六级仔细阅读（128 套 / 256 篇 / 1280 题）'],
  ['cet_reading2_bank.js', '四六级 Part III 另两节：选词填空 26–35 + 长篇阅读 36–45（256 条）'],
  ['cet_writing_bank.js', '四六级写作（140 套：题目 + 范文 + 中译 + 解析）'],
  ['cet_translation_bank.js', '四六级翻译（140 套：中文原文 + 参考译文 + 词汇要点）'],
  ['cet_train_bank.js', '四六级阅读精讲（639 题：按题型分类，带定位句 + 同义替换 + 干扰项点评）'],
  ['cet46-words.js', '四六级大纲词汇（备用）'],
  ['cloze_bank.js', '考研完形（备用）'],
  ['readings.js', '考研阅读（备用）'],
  ['gaokao_readings.js', '高考阅读（备用）'],
]

const force = process.argv.includes('--force')
fs.mkdirSync(OUT, { recursive: true })

let downloaded = 0
for (const [name, note] of FILES) {
  const target = path.join(OUT, name)
  if (!force && fs.existsSync(target) && fs.statSync(target).size > 1024) {
    console.log(`[skip] ${name}（${(fs.statSync(target).size / 1024 / 1024).toFixed(1)} MB，加 --force 重新下载）`)
    continue
  }
  const url = `https://baifenbai.xyz/data/${name}`
  try {
    const response = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://baifenbai.xyz/' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length < 1024) throw new Error(`响应太小（${buffer.length} 字节）`)
    fs.writeFileSync(target, buffer)
    downloaded += 1
    console.log(`[ok] ${name}  ${(buffer.length / 1024 / 1024).toFixed(1)} MB  ${note}`)
  } catch (error) {
    console.log(`[warn] ${name} 下载失败：${error.message}`)
    process.exitCode = 1
  }
}

console.log(`下载 ${downloaded} 个文件到 ${path.relative(ROOT, OUT)}；下一步 node scripts/import-baifenbai.mjs --write --create`)
