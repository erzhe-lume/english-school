import type { Quadrants, WeekPoint } from '../../shared/types'

/**
 * 0 就是 0：以前用 Math.max(3, ...) 给零值留了一小截，看起来像「有数据」。
 * 非零值才保留 3% 的最小可见高度。
 */
function barHeight(value: number, max: number): string {
  if (value <= 0) return '0%'
  return `${Math.max(3, (value / max) * 100)}%`
}

export function WeekChart({ data }: { data: WeekPoint[] }) {
  const max = Math.max(1, ...data.map((point) => Math.max(point.words, point.questions)))
  const hasData = data.some((point) => point.words > 0 || point.questions > 0)
  return (
    <div className="week-chart">
      <div className="chart-legend">
        <span><i className="legend-dot words" />单词</span>
        <span><i className="legend-dot questions" />题目</span>
      </div>
      <div className="week-bars" role="img" aria-label="最近七天学习数量">
        {!hasData ? <span className="chart-empty">做一题，这里就有第一根线。</span> : null}
        {data.map((point) => (
          <div className="week-day" key={point.date}>
            <div className="bar-pair">
              <span
                className="bar bar-words"
                style={{ height: barHeight(point.words, max) }}
                title={`${point.words} 个单词`}
              />
              <span
                className="bar bar-questions"
                style={{ height: barHeight(point.questions, max) }}
                title={`${point.questions} 道题`}
              />
            </div>
            <span className="week-label">{point.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const MASTERY_LABELS = ['待复习', '刚记住', '有印象', '较熟', '熟', '很熟']
const MASTERY_TONES = ['box-0', 'box-1', 'box-2', 'box-3', 'box-4', 'box-5']

export function MasteryBars({
  mastery,
  newWords,
}: {
  mastery: number[]
  newWords?: number
}) {
  const total = mastery.reduce((sum, value) => sum + value, 0) + (newWords ?? 0)
  const rows = [
    ...(newWords === undefined
      ? []
      : [{ label: '未学', value: newWords, tone: 'box-new' }]),
    ...mastery.map((value, index) => ({
      label: MASTERY_LABELS[index],
      value,
      tone: MASTERY_TONES[index],
    })),
  ]
  return (
    <div className="mastery-bars" aria-label="单词掌握度分布">
      {rows.map((row) => (
        <div className="mastery-row" key={row.label}>
          <span className="mastery-label">{row.label}</span>
          <span className="mastery-track">
            <span
              className={`mastery-fill ${row.tone}`}
              style={{ width: `${total ? (row.value / total) * 100 : 0}%` }}
            />
          </span>
          <span className="mastery-count">{row.value}</span>
        </div>
      ))}
    </div>
  )
}

const QUADRANTS = [
  {
    key: 'confidentCorrect' as const,
    title: '稳对',
    note: '确定且答对',
    tone: 'good',
  },
  {
    key: 'uncertainCorrect' as const,
    title: '蒙对',
    note: '不确定但答对',
    tone: 'warm',
  },
  {
    key: 'confidentWrong' as const,
    title: '稳错',
    note: '确定却答错',
    tone: 'bad',
  },
  {
    key: 'uncertainWrong' as const,
    title: '蒙错',
    note: '不确定且答错',
    tone: 'neutral',
  },
]

export function QuadrantGrid({ quadrants, compact = false }: { quadrants: Quadrants; compact?: boolean }) {
  return (
    <div className={`quadrant-grid${compact ? ' compact' : ''}`}>
      {QUADRANTS.map((item) => (
        <div className={`quadrant-card tone-${item.tone}`} key={item.key}>
          <span className="quadrant-title">{item.title}</span>
          <strong>{quadrants[item.key]}</strong>
          <span className="quadrant-note">{item.note}</span>
        </div>
      ))}
      {!compact ? (
        <div className="quadrant-unanswered">
          未作答 <strong>{quadrants.unanswered}</strong> 题
        </div>
      ) : null}
    </div>
  )
}
