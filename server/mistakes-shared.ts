import { z } from 'zod'

import type { SectionType } from '../shared/types'

/**
 * 错题系列的共用件：查询参数与两套行类型。
 *
 * 放在这里而不是塞回某个路由文件，是因为「列表」与「复习册」共用同一个查询参数集
 * （type / paper / q / status），两边的过滤顺序必须一致，否则同一个筛选在
 * 清单和册子里会给出不同的题数——这类不一致比少了功能更难查。
 */

export const listQuery = z.object({
  type: z.string().trim().max(20).optional(),
  // 试卷筛选也收到服务端：前端过滤只看得到前 200 条，册子要按整池算。
  paper: z.string().trim().max(80).optional(),
  // 册子里的二次搜索：只搜题干，够用且不会误伤解析里的词。
  q: z.string().trim().max(40).optional(),
  // favorited 是「收藏」筛选：与 todo/mastered 并列，不叠加。
  status: z.enum(['todo', 'mastered', 'favorited', 'all']).default('all'),
})

export type ListQuery = z.infer<typeof listQuery>

/** 逐题清单用到的列（每行是一道错题 + 它的标记）。 */
export interface MistakeRow {
  attempt_id: string
  paper_id: string
  paper_title: string
  section_id: string
  section_title: string
  section_type: string
  question_id: number
  no: number
  stem: string
  selected: string | null
  correct_answer: string
  uncertain: string | null
  checked_at: string
  retry_count: number | null
  mastered_at: string | null
  note: string | null
  favorited_at: string | null
}

/** 复习册聚合用到的列（多带原文与音频）。 */
export interface UnitRow {
  paper_id: string
  paper_title: string
  section_id: string
  section_title: string
  section_type: SectionType
  passage: string | null
  passage_title: string | null
  paragraphs_json: string | null
  audio_file: string | null
  question_id: number
  no: number
  stem: string
  selected: string | null
  correct_answer: string
  checked_at: string
  retry_count: number | null
  mastered_at: string | null
  note: string | null
  favorited_at: string | null
}
