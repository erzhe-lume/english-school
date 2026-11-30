#!/usr/bin/env node
/**
 * 清理长期不活跃的游客账号。
 *
 * 游客能完整用（做题、背词、加生词），但多数试一次就走。users 里堆几千个空壳会让
 * 「注册用户数」失真、备份虚胖。只删 is_guest = 1 且创建超过 N 天的账号，级联带走
 * 它们的作答、生词、笔记；正式账号一律不碰。
 *
 * 用法：
 *   npm run clean:guests                 # 预览：只报告要删几个
 *   npm run clean:guests -- --apply      # 真删
 *   npm run clean:guests -- --days=60    # 换阈值（默认 30）
 *
 * 建议放进 cron：每天凌晨跑一次 --apply。
 */
import { db } from '../server/db'
import { cleanGuests } from '../server/guest-merge'

const args = process.argv.slice(2)
const daysArg = args.find((arg) => arg.startsWith('--days='))
const days = daysArg ? Number(daysArg.slice('--days='.length)) : 30
const apply = args.includes('--apply')

if (!Number.isFinite(days) || days < 1) {
  console.error('--days 需要是一个正整数，例如 --days=60')
  process.exit(1)
}

const result = cleanGuests(db, { days, dryRun: !apply })
if (apply) {
  console.log(`已删除 ${result.removed} 个游客账号（创建超过 ${days} 天）及其作答、生词、笔记。`)
} else {
  console.log(`将要删除 ${result.matched} 个游客账号（创建超过 ${days} 天）。加 --apply 才会真删。`)
}
