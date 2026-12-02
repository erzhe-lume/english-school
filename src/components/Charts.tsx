import type { Quadrants, TrendPoint, WeekPoint } from '../../shared/types'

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
  if (!hasData) {
    return (
      <div className="week-chart">
        <div className="chart-blank">
          <span className="eyebrow">NO DATA YET</span>
          <p>这周还没有记录。做一套真题、或者背十个词，这里就会长出柱子。</p>
        </div>
      </div>
    )
  }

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


/**
 * 30 天趋势：上面一条是「每天做题的正确率」，下面一条是「累计学过的词」。
 * 只看当天快照看不出进步，得把这两条线放在同一段时间里对比。
 */
export function TrendChart({ data }: { data: TrendPoint[] }) {
  const width = 600
  const height = 150
  const padX = 26
  const padY = 18
  const innerW = width - padX * 2
  const innerH = height - padY * 2
  const counted = data.filter((point) => point.questions > 0)
  const maxLearned = Math.max(1, ...data.map((point) => point.learned))
  const x = (index: number) => (data.length <= 1 ? padX : padX + (index / (data.length - 1)) * innerW)
  const accuracyY = (value: number) => padY + innerH - Math.max(0, Math.min(1, value)) * innerH
  const learnedY = (value: number) => padY + innerH - (value / maxLearned) * innerH
  const accuracyPoints = data
    .map((point, index) => (point.questions > 0 ? `${x(index).toFixed(1)},${accuracyY(point.accuracy).toFixed(1)}` : ''))
    .filter(Boolean)
    .join(' ')
  const learnedPoints = data.map((point, index) => `${x(index).toFixed(1)},${learnedY(point.learned).toFixed(1)}`).join(' ')

  // 「进步了多少」得切成前后两段比，整体正确率会把自己平均掉。
  const half = Math.floor(counted.length / 2)
  const rateOf = (list: TrendPoint[]) => {
    const total = list.reduce((sum, point) => sum + point.questions, 0)
    const correct = list.reduce((sum, point) => sum + point.correct, 0)
    return total ? correct / total : null
  }
  const early = half >= 2 ? rateOf(counted.slice(0, half)) : null
  const late = half >= 2 ? rateOf(counted.slice(half)) : null
  const delta = early !== null && late !== null ? Math.round((late - early) * 100) : null
  const overall = rateOf(counted)

  if (counted.length === 0) {
    return (
      <div className="trend-chart">
        <div className="chart-blank">
          <span className="eyebrow">NO DATA YET</span>
          <p>这 30 天还没有做题记录。做一套卷子，这条线就会起来。</p>
        </div>
      </div>
    )
  }

  const summary = [
    overall === null
      ? '还没有可以比较的正确率'
      : `30 天做了 ${counted.reduce((sum, point) => sum + point.questions, 0)} 道题，整体正确率 ${Math.round(overall * 100)}%`,
    delta === null
      ? '再攒几天数据，就能看出前后两段的差距'
      : delta >= 0
        ? `后一半比前一半高 ${delta} 个百分点`
        : `后一半比前一半低 ${Math.abs(delta)} 个百分点，回头看看错题本`,
    `累计学过 ${data[data.length - 1]?.learned ?? 0} 个词`,
  ].join('；') + '。'

  // 只有一两天数据时，折线只是一段孤零零的斜线，读不出趋势。
  // 少于三天就只留这句话，等数据攒够再把图放出来。
  if (counted.length < 3) {
    return (
      <div className="trend-chart trend-thin">
        <p className="trend-summary">{summary}</p>
      </div>
    )
  }

  return (
    <div className="trend-chart">
      <div className="chart-legend">
        <span><i className="legend-dot accuracy" />正确率</span>
        <span><i className="legend-dot learned" />累计学过的词</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="最近三十天正确率与词汇量趋势">
        <line className="trend-axis" x1={padX} y1={padY + innerH} x2={width - padX} y2={padY + innerH} />
        <polyline className="trend-line learned" points={learnedPoints} />
        {accuracyPoints ? <polyline className="trend-line accuracy" points={accuracyPoints} /> : null}
        {data.map((point, index) =>
          point.questions > 0 ? (
            <circle
              key={point.date}
              className="trend-dot"
              cx={x(index)}
              cy={accuracyY(point.accuracy)}
              r={2.6}
            >
              <title>{`${point.label} · ${point.correct}/${point.questions}（${Math.round(point.accuracy * 100)}%）`}</title>
            </circle>
          ) : null,
        )}
        <text className="trend-tick" x={padX} y={height - 3}>{data[0]?.label ?? ''}</text>
        <text className="trend-tick end" x={width - padX} y={height - 3}>{data[data.length - 1]?.label ?? ''}</text>
      </svg>
      <p className="trend-summary">{summary}</p>
    </div>
  )
}

const MASTERY_LABELS = ['待复习', '今天', '几天内', '一两周', '一个月', '两个月以上']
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
