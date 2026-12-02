import type { QuestionPractice, SectionPractice, TranscriptGroup } from '../../shared/types'
import { splitEnglishSentences } from '../../shared/sentence'

/** 组名里自带题号区间：`Conversation One（1-4）`。这是把题目和原文对上的唯一线索。 */
export function rangeOfLabel(label: string): { from: number; to: number } | null {
  const matched = label.match(/[（(]\s*(\d+)\s*[-–—~至]\s*(\d+)\s*[)）]/)
  if (!matched) return null
  const from = Number(matched[1])
  const to = Number(matched[2])
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? { from, to } : null
}

export function cleanLabel(label: string): string {
  return label.replace(/\s*[（(]\s*\d+\s*[-–—~至]\s*\d+\s*[)）]\s*$/, '').trim()
}

/**
 * 没有分组音频的卷子：按标点切句，切得粗一点没关系，句子可读、可点词就够了。
 *
 * 规则与精读共用 `shared/sentence.ts`：`Dr. Smith`、`U.S. Army`、`3.5`、`Lynda.com`
 * 这类不该断的地方不会断，省得听力原文里出现半句话。
 */
export function splitTranscriptSentences(text: string): string[] {
  return splitEnglishSentences(text.replace(/\s+/g, ' '))
}

export interface ListeningUnit {
  key: string
  label: string
  from: number
  to: number
  startMs?: number
  endMs?: number
  questions: QuestionPractice[]
  transcripts: TranscriptGroup[]
}

/**
 * 一段录音一个单元：组名 + 题号区间 + 时间范围 + 该组题目 + 该组原文。
 *
 * 原文和题目对不上的根源是数据结构：题目只有 Section A/B/C 这种粗分组，
 * 而原文的组名里带着 `（1-4）` 这样的题号区间。所以优先用原文的区间切单元，
 * 没有区间（4 套由 PDF 补出的原文）时退回 meta.groups，并把原文按顺序挂到
 * Section A / B / C 上——2 段对话、2 篇短文、3 篇讲座是四六级的固定结构。
 */
export function buildUnits(section: SectionPractice, transcripts: TranscriptGroup[]): ListeningUnit[] {
  const questions = section.questions
  const ranged = transcripts.filter((group) => rangeOfLabel(group.label))

  if (ranged.length === transcripts.length && ranged.length > 0) {
    return ranged.map((group, index) => {
      const range = rangeOfLabel(group.label)!
      return {
        key: `unit-${index}`,
        label: cleanLabel(group.label),
        from: range.from,
        to: range.to,
        startMs: group.startMs,
        endMs: group.endMs,
        questions: questions.filter((item) => item.no >= range.from && item.no <= range.to),
        transcripts: [group],
      }
    })
  }

  const groups = section.meta.groups || []
  if (groups.length) {
    // 四六级固定结构：2 段对话、2 篇短文、剩下都是讲座/篇章。
    const cuts = [2, 2]
    let cursor = 0
    return groups.map((group, index) => {
      const from = Number(group.from)
      const to = Number(group.to)
      const take = index < cuts.length ? cuts[index] : transcripts.length - cursor
      const slice = transcripts.slice(cursor, cursor + Math.max(0, take))
      cursor += slice.length
      return {
        key: `unit-${index}`,
        label: group.label,
        from,
        to,
        startMs: slice[0]?.startMs,
        endMs: slice[slice.length - 1]?.endMs,
        questions: questions.filter((item) => item.no >= from && item.no <= to),
        transcripts: slice,
      }
    })
  }

  return [
    {
      key: 'unit-all',
      label: '听力',
      from: questions[0]?.no ?? 1,
      to: questions[questions.length - 1]?.no ?? questions.length,
      startMs: transcripts[0]?.startMs,
      endMs: transcripts[transcripts.length - 1]?.endMs,
      questions,
      transcripts,
    },
  ]
}

export function kindOf(label: string): string {
  if (/conversation/i.test(label)) return 'CONVERSATION'
  if (/passage/i.test(label)) return 'PASSAGE'
  if (/recording|lecture|talk/i.test(label)) return 'LECTURE'
  if (/news/i.test(label)) return 'NEWS'
  return 'SECTION'
}
