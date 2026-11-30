import { db, getActiveBook } from './db'
import { badRequest } from './http'
import type { UserSettings } from '../shared/types'

/**
 * 用户设置的数据访问。
 *
 * 设置是「一张表上的几列」，读的时候必须一次拿全：分开查会让
 * 「改了每日目标、配额却回退」这种问题只在并发时出现。
 */

interface SettingRow {
  daily_goal: number
  exam_date: string
  review_cap: number
}

export function readSettings(userId: string): UserSettings {
  const row = db.prepare('SELECT daily_goal, exam_date, review_cap FROM users WHERE id = ?').get(userId) as
    | SettingRow
    | undefined
  return {
    dailyGoal: row?.daily_goal ?? 20,
    activeBook: getActiveBook(userId),
    examDate: row?.exam_date ?? '',
    reviewCap: row?.review_cap ?? 60,
  }
}

export interface SettingsPatch {
  dailyGoal?: number
  activeBook?: string
  examDate?: string
  reviewCap?: number
}

export function updateSettings(userId: string, patch: SettingsPatch): UserSettings {
  // 词书要先校验存在：直接写 users.active_book 会留下一个指向不存在词书的指针，
  // 之后每次取当前词书都退化成空，用户以为自己的书丢了。
  if (patch.activeBook !== undefined && !systemBookExists(patch.activeBook)) {
    badRequest('词书不存在')
  }
  db.transaction(() => {
    if (patch.dailyGoal !== undefined) {
      db.prepare('UPDATE users SET daily_goal = ? WHERE id = ?').run(patch.dailyGoal, userId)
    }
    if (patch.examDate !== undefined) {
      db.prepare('UPDATE users SET exam_date = ? WHERE id = ?').run(patch.examDate, userId)
    }
    if (patch.reviewCap !== undefined) {
      db.prepare('UPDATE users SET review_cap = ? WHERE id = ?').run(patch.reviewCap, userId)
    }
    if (patch.activeBook !== undefined) {
      db.prepare('UPDATE users SET active_book = ? WHERE id = ?').run(patch.activeBook, userId)
    }
  })()
  return readSettings(userId)
}

export function systemBookExists(bookId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM system_wordbooks WHERE id = ?').get(bookId))
}

export function listBookOptions(): Array<{ id: string; title: string }> {
  return db.prepare('SELECT id, title FROM system_wordbooks ORDER BY sort_order ASC, id ASC').all() as Array<{
    id: string
    title: string
  }>
}
