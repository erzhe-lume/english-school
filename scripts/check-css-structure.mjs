/**
 * 结构门禁：styles-tablet.css 不允许出现「顶层普通规则」或「规则嵌套进规则」。
 *
 * 为什么需要它：这份文件少写一个 `}` 时，花括号总数仍然可能配平（最后那个 `}`
 * 替它兜住了），于是语法合法、任何解析器都不报错，但后面十几条规则会悄悄变成
 * `.transcript-line-zh .app-shell .drill-option` 这种永不匹配的选择器，或者泄漏到
 * 顶层把 styles-practice.css 里的值压掉。这种错只能靠结构断言抓。
 */
import fs from 'node:fs'
import path from 'node:path'

const ALLOWED_TOP_LEVEL = /^@(media|supports|layer|keyframes|font-face|import|charset)/

function strip(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g, '""')
}

function check(file) {
  const text = strip(fs.readFileSync(file, 'utf8'))
  const stack = []
  const problems = []
  let buffer = ''
  let opens = 0
  let closes = 0

  for (const char of text) {
    if (char === '{') {
      opens += 1
      const selector = buffer.trim().replace(/\s+/g, ' ')
      const parent = stack[stack.length - 1]
      if (!parent && !ALLOWED_TOP_LEVEL.test(selector)) {
        problems.push(`顶层出现普通规则：${selector.slice(0, 60)}`)
      }
      if (parent && !parent.startsWith('@') && !selector.startsWith('@')) {
        problems.push(`规则嵌套进规则：${parent.slice(0, 40)} → ${selector.slice(0, 40)}`)
      }
      stack.push(selector)
      buffer = ''
    } else if (char === '}') {
      closes += 1
      if (!stack.length) problems.push('多出一个右花括号')
      else stack.pop()
      buffer = ''
    } else {
      buffer += char
    }
  }

  if (opens !== closes) problems.push(`花括号 ${opens}/${closes} 不配平`)
  if (stack.length) problems.push(`有 ${stack.length} 个块没闭合：${stack.map((s) => s.slice(0, 30)).join(' | ')}`)
  return { opens, closes, problems }
}

const targets = process.argv.slice(2)
if (!targets.length) {
  console.error('用法：node scripts/check-css-structure.mjs <file.css> [more.css]')
  process.exit(1)
}

let failed = false
for (const target of targets) {
  const file = path.resolve(target)
  if (!fs.existsSync(file)) {
    console.error(`✗ 找不到 ${target}`)
    failed = true
    continue
  }
  const { opens, closes, problems } = check(file)
  const label = path.basename(file)
  if (problems.length) {
    failed = true
    console.error(`✗ ${label}（{ ${opens} } ${closes}）`)
    for (const problem of problems.slice(0, 8)) console.error(`    ${problem}`)
    if (problems.length > 8) console.error(`    …共 ${problems.length} 条`)
  } else {
    console.log(`✓ ${label}（{ ${opens} } ${closes}）结构干净`)
  }
}

process.exit(failed ? 1 : 0)
