import type { Level, Scope, SectionType } from '../shared/types'

/**
 * 数据库行的形状。
 *
 * 这三个接口原来各自躺在 `server/routes/{words,wordbooks,notebook}.ts` 里，
 * 字段有 90% 重合（`WordRow` 与 `CustomWordRow` 只差 `is_core`/`book` 是否可空），
 * 改一个列名要记得改三处。统一放这里之后，路由文件只管「查什么、怎么拼成响应」。
 *
 * 这里放**所有表**的行类型：DDL 在 `server/schema.ts`，行的形状在这里，
 * 两边对着看就知道「改一列会影响谁」。查询结果（联表读模型、错题聚合行）
 * 仍留在使用它的文件旁边 —— 那些不是表形状，是某个端点的投影。
 */

/** words 表一行，可带 word_reviews / notebook 的联表字段。 */
export interface WordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  example_source?: string
  level: Level
  is_core: number
  book: string
  box?: number | null
  due_at?: string | null
  in_notebook?: number
  notebook_context?: string | null
  notebook_form?: string | null
}

/** 词书里的一个词：没有 is_core，book 可能来自联表且可能为空。 */
export interface WordbookWordRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  example_source?: string
  level: Level
  book?: string | null
  box?: number | null
  due_at?: string | null
  in_notebook?: number
}

/** 生词本一行：在词条字段之外带上下文与出处。 */
export interface NotebookRow {
  id: number
  headword: string
  phonetic: string
  pos: string
  meaning_cn: string
  example_en: string
  example_cn: string
  example_form: string
  example_source?: string
  level: Level
  book: string
  context_en: string
  source_question_id: number | null
  source_no: number | null
  source_paper_id: string | null
  source_paper_title: string | null
  box: number | null
  due_at: string | null
  created_at: string
}

/** 间隔复习的原箱位（只读三个计数，用来算下一阶）。 */
export interface ReviewRow {
  box: number
  correct_count: number
  wrong_count: number
}

/** papers 表一行。 */
export interface PaperRow {
  id: string
  title: string
  level: 'cet4' | 'cet6'
  source_note: string
  duration_min: number
  order_no: number
}

/** sections 表一行（`meta_json`/`paragraphs_json` 是字符串，用的时候再解析）。 */
export interface SectionRow {
  id: string
  paper_id: string
  order_no: number
  title: string
  passage_title: string
  passage: string
  translation: string
  paragraphs_json: string
  instructions: string
  type: SectionType
  audio_file: string
  duration_min: number
  meta_json: string
}

/** questions 表一行。 */
export interface QuestionRow {
  id: number
  section_id: string
  order_no: number
  no: number
  stem: string
  options_json: string
  answer: string
  explanation_json: string
  key_words_json: string
  group_label: string
}

/** attempts 表一行。 */
export interface AttemptRow {
  id: string
  user_id: string
  paper_id: string
  scope: Scope
  status: 'in_progress' | 'finished'
  correct_count: number
  total_count: number
  started_at: string
  finished_at: string | null
}

/** answers 表一行。 */
export interface AnswerRow {
  question_id: number
  selected: string | null
  uncertain: string | null
  is_correct: number | null
  time_ms: number
  checked_at: string | null
}

/** attempt_sections 表一行。 */
export interface AttemptSectionRow {
  section_id: string
  submitted_at: string
  correct_count: number
  total_count: number
}

/** responses 表一行（主观题草稿与自评）。 */
export interface ResponseRow {
  section_id: string
  content: string
  word_count: number
  self_json: string
  updated_at: string
}
