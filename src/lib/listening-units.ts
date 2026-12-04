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
 * 分组优先级：
 * 1. **题目自己的 group_label** —— 题干上写的就是「这段录音考哪几题」，最权威；
 *    meta.groups 在个别套卷里被截断过（少一组，最后 1–2 道题就永远不渲染）。
 * 2. 原文本事里的 `Conversation One（1-4）` 区间。
 * 3. meta.groups（四套由 PDF 补出的原文没有逐段区间）。
 * 4. 兜底：整节一个单元。
 */
export function buildUnits(section: SectionPractice, transcripts: TranscriptGroup[]): ListeningUnit[] {
  const labels = new Set(
    section.questions.map((question) => question.groupLabel?.trim() || '').filter((label) => label.length > 0),
  )

  // —— 1. 题目侧分组（真实数据都走这条）
  if (labels.size >= 2) {
    const buckets = new Map<string, QuestionPractice[]>()
    for (const question of section.questions) {
      const label = question.groupLabel?.trim() || '听力'
      const list = buckets.get(label)
      if (list) list.push(question)
      else buckets.set(label, [question])
    }

    const units: ListeningUnit[] = [...buckets].map(([label, items], index) => ({
      key: `unit-${index}`,
      label,
      from: Math.min(...items.map((item) => item.no)),
      to: Math.max(...items.map((item) => item.no)),
      questions: items,
      transcripts: [],
    }))

    return attachTranscripts(units, transcripts)
  }

  // —— 2. 原文区间
  const ranged = transcripts.filter((group) => rangeOfLabel(group.label))
  if (ranged.length === transcripts.length && ranged.length > 0) {
    const units: ListeningUnit[] = ranged.map((group, index) => {
      const range = rangeOfLabel(group.label)!
      return {
        key: `unit-${index}`,
        label: cleanLabel(group.label),
        from: range.from,
        to: range.to,
        startMs: group.startMs,
        endMs: group.endMs,
        questions: section.questions.filter((item) => item.no >= range.from && item.no <= range.to),
        transcripts: [group],
      }
    })
    return units
  }

  // —— 3. meta.groups：四六级固定结构，2 段对话、2 篇短文、剩下都是讲座/篇章
  const groups = section.meta.groups || []
  if (groups.length) {
    const cuts = [2, 2]
    let cursor = 0
    const units: ListeningUnit[] = groups.map((group, index) => {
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
        questions: section.questions.filter((item) => item.no >= from && item.no <= to),
        transcripts: slice,
      }
    })
    return units
  }

  // —— 4. 兜底
  return [
    {
      key: 'unit-all',
      label: '听力',
      from: section.questions[0]?.no ?? 1,
      to: section.questions[section.questions.length - 1]?.no ?? section.questions.length,
      startMs: transcripts[0]?.startMs,
      endMs: transcripts[transcripts.length - 1]?.startMs,
      questions: section.questions,
      transcripts,
    },
  ]
}

/** 把原文挂到题目侧分组上：带区间的按区间落位，不带区间的按顺序填空。 */
function attachTranscripts(units: ListeningUnit[], transcripts: TranscriptGroup[]): ListeningUnit[] {
  const seen = new Set<string>()
  const loose: TranscriptGroup[] = []
  for (const group of transcripts) {
    const fingerprint = `${group.label}|${group.startMs ?? ''}|${(group.transcript || '').slice(0, 40)}`
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    const range = rangeOfLabel(group.label)
    if (!range) {
      loose.push(group)
      continue
    }
    const target = units.find((unit) => range.from >= unit.from && range.from <= unit.to) ?? units[units.length - 1]
    target.transcripts.push(group)
  }

  let cursor = 0
  for (const unit of units) {
    if (unit.transcripts.length || cursor >= loose.length) continue
    unit.transcripts.push(loose[cursor])
    cursor += 1
  }

  return units
    .sort((left, right) => left.from - right.from)
    .map((unit) => ({
      ...unit,
      startMs: unit.transcripts[0]?.startMs,
      endMs: unit.transcripts[unit.transcripts.length - 1]?.endMs,
    }))
}

export function kindOf(label: string): string {
  if (/conversation/i.test(label)) return 'CONVERSATION'
  if (/passage/i.test(label)) return 'PASSAGE'
  if (/recording|lecture|talk/i.test(label)) return 'LECTURE'
  if (/news/i.test(label)) return 'NEWS'
  return 'SECTION'
}
