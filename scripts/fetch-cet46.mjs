#!/usr/bin/env node
// 从 GitHub 取 CET46-Resources（题干 + 解析 + 部分 Word 版），落盘成可复现的素材目录。
//
//   node scripts/fetch-cet46.mjs                 # 下载到 .tmp/cet46-full（已存在则跳过）
//   node scripts/fetch-cet46.mjs --force         # 重新下载
//   node scripts/fetch-cet46.mjs --dir=D:/cet46  # 指定目录（也可用 CET46_DIR）
//   node scripts/fetch-cet46.mjs --inventory-only # 只重算清单
//
// 产物：
//   <dir>/                         六级真题/ 四级真题/ 翻译与写作（每日更新）/
//   data/source/extracted/cet46-inventory.json   清单（级别 / 月份 / 套号 / 角色 / 字节 / sha256 前 16 位）
//
// 为什么用 git archive 而不是下载 zip：仓库 2 GB 且 CDN 在大陆常被限速，
// git 协议走一次就能拿到全部，且能按目录裁剪（.github、assets 不取）。

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = process.env.CET46_REPO || 'https://github.com/0609x/CET46-Resources.git'
const WANTED = ['六级真题', '四级真题', '翻译与写作（每日更新）']

const args = process.argv.slice(2)
const force = args.includes('--force')
const inventoryOnly = args.includes('--inventory-only')
const dirArg = args.find((arg) => arg.startsWith('--dir='))
const dest = path.resolve(
  dirArg ? dirArg.slice('--dir='.length) : process.env.CET46_DIR || path.join(ROOT, '.tmp', 'cet46-full'),
)
const cloneDir = path.join(ROOT, '.tmp', 'cet46-resources')

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { encoding: 'utf8', stdio: options.stdio || 'pipe', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${cmd} ${cmdArgs.join(' ')} 失败（exit ${result.status}）：${result.stderr || result.stdout || ''}`)
  }
  return result.stdout || ''
}

function countFiles(dir) {
  let total = 0
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(current, entry.name))
      else total += 1
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return total
}

function download() {
  if (!force && countFiles(dest) > 0) {
    console.log(`[skip] 素材已在 ${dest}（${countFiles(dest)} 个文件），要重下加 --force`)
    return
  }

  // 只取 blob 指针，先拿到目录树；真正的文件在 archive 时按需取。
  // 已有浅克隆就增量拉，不要重复 clone——仓库会持续补新的真题（2025.12 六级、2026.06 四六级）。
  if (fs.existsSync(path.join(cloneDir, '.git'))) {
    console.log('[git ] fetch 最新提交')
    run('git', ['-C', cloneDir, 'fetch', '--depth', '1', 'origin', 'HEAD'], { stdio: 'inherit' })
    run('git', ['-C', cloneDir, 'reset', '--hard', 'FETCH_HEAD'], { stdio: 'inherit' })
  } else {
    fs.mkdirSync(path.dirname(cloneDir), { recursive: true })
    console.log(`[git ] clone ${REPO}`)
    run('git', ['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', REPO, cloneDir])
  }
  const head = run('git', ['-C', cloneDir, 'log', '-1', '--pretty=%h %s']).trim()
  console.log(`[git ] HEAD ${head}`)

  fs.mkdirSync(dest, { recursive: true })
  const archive = path.join(ROOT, '.tmp', 'cet46-full.tar')
  console.log(`[git ] archive → ${archive}`)
  run('git', ['-C', cloneDir, 'archive', '--format=tar', `--output=${archive}`, 'HEAD', ...WANTED], {
    stdio: 'inherit',
  })

  console.log(`[tar ] 解包 → ${dest}`)
  run('tar', ['-xf', archive, '-C', dest], { stdio: 'inherit' })
  fs.rmSync(archive, { force: true })
  console.log(`[ok  ] ${countFiles(dest)} 个文件`)
}

function setNo(name) {
  const cn = name.match(/第\s*([123一二三])\s*套/)
  if (cn) {
    const map = { 一: 1, 二: 2, 三: 3 }
    const digit = map[cn[1]] ?? Number(cn[1])
    if (digit) return digit
  }
  const underscore = name.match(/_(\d)(?:_ans)?\.pdf$/i)
  return underscore ? Number(underscore[1]) : null
}

function inventory() {
  const items = []
  for (const top of WANTED) {
    const base = path.join(dest, top)
    if (!fs.existsSync(base)) continue
    const level = top.startsWith('六级') ? 'cet6' : top.startsWith('四级') ? 'cet4' : 'other'
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const month = entry.name
      const walk = (dir) => {
        for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, file.name)
          if (file.isDirectory()) {
            walk(full)
            continue
          }
          if (!/\.(pdf|doc|docx|rtf)$/i.test(file.name)) continue
          const stat = fs.statSync(full)
          const role = /解析|ans/i.test(full.replace(dest, '')) ? 'answer' : 'paper'
          items.push({
            level,
            month,
            set: setNo(file.name),
            role,
            file: path.relative(dest, full).replaceAll('\\', '/'),
            bytes: stat.size,
            sha256: createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16),
          })
        }
      }
      walk(path.join(base, month))
    }
  }
  items.sort((a, b) => (a.level + a.month + a.file).localeCompare(b.level + b.month + b.file))
  const out = path.join(ROOT, 'data', 'source', 'extracted', 'cet46-inventory.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify({ repo: REPO, count: items.length, items }, null, 1)}\n`, 'utf8')
  const byLevel = items.reduce((acc, item) => {
    acc[item.level] = (acc[item.level] || 0) + 1
    return acc
  }, {})
  console.log(`[ok  ] 清单 ${items.length} 条 ${JSON.stringify(byLevel)} → ${path.relative(ROOT, out)}`)
}

if (!inventoryOnly) download()
inventory()
