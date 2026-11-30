import { db } from './db'
import type { SectionType } from '../shared/types'

/**
 * 组卷单元：把「同一场考试的同一套」当成一个整体来看，而不是把 128 行摊平。
 *
 * 为什么不是「按试卷 id」直接列：题库里有的卷只收到写作 + 翻译两节（我们叫残组），
 * 单看试卷标题看不出来。组卷单元带上「哪几种题型齐了 / 缺哪种」，用户才知道
 * 这一套是能完整模考，还是只能练写译。
 *
 * 键用 (level, year, month, set_no) 复合——只用 year-month 会把同场的第二、三套并成一组。
 */
export interface PaperGroup {
  key: string
  level: 'cet4' | 'cet6'
  year: number
  month: number
  setNo: number
  title: string
  paperIds: string[]
  types: SectionType[]
  sections: number
  questions: number
  complete: boolean
}

const FULL_TYPES: SectionType[] = [
  'writing',
  'listening',
  'cloze',
  'matching',
  'reading',
  'translation',
]

interface GroupRow {
  paper_id: string
  level: string
  year: number | null
  month: number | null
  set_no: number | null
  title: string
  section_type: string | null
  questions: number
}

export function listPaperGroups(level: 'cet4' | 'cet6' | 'all' = 'all'): PaperGroup[] {
  const levelFilter = level === 'all' ? '' : 'AND p.level = @level'
  const rows = db
    .prepare(
      `SELECT p.id AS paper_id, p.level, p.year, p.month, p.set_no, p.title,
              s.type AS section_type,
              (SELECT COUNT(*) FROM questions q WHERE q.section_id = s.id) AS questions
         FROM papers p
         LEFT JOIN sections s ON s.paper_id = p.id
        WHERE 1 = 1 ${levelFilter}
        ORDER BY p.level, p.year DESC, p.month DESC, p.set_no`,
    )
    .all(level === 'all' ? {} : { level }) as GroupRow[]

  const groups = new Map<string, PaperGroup>()
  for (const row of rows) {
    const year = row.year ?? 0
    const month = row.month ?? 0
    const setNo = row.set_no ?? 1
    const key = `${row.level}-${String(year)}-${String(month).padStart(2, '0')}-${String(setNo).padStart(2, '0')}`
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        level: row.level === 'cet4' ? 'cet4' : 'cet6',
        year,
        month,
        setNo,
        title: row.title,
        paperIds: [],
        types: [],
        sections: 0,
        questions: 0,
        complete: false,
      }
      groups.set(key, group)
    }
    if (!group.paperIds.includes(row.paper_id)) group.paperIds.push(row.paper_id)
    if (row.section_type) {
      group.sections += 1
      group.questions += row.questions
      const type = row.section_type as SectionType
      if (!group.types.includes(type)) group.types.push(type)
    }
  }

  return [...groups.values()].map((group) => ({
    ...group,
    complete: FULL_TYPES.every(
      (type) => group.types.includes(type) || (type === 'reading' && group.types.includes('reading')),
    ),
  }))
}
