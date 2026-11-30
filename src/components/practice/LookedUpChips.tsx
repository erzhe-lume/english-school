/**
 * 「本篇查过 N 词」的 chip 条：阅读、选词、长篇三节共用。
 * 复习时刻回看自己查过哪些词，在选词/长篇里比阅读更有用
 * （选词的 15 个候选词往往正是卡住的地方）。
 */
export function LookedUpChips({
  lookedUp,
  onOpen,
  label = '本篇',
}: {
  lookedUp: { raw: string; context: string }[]
  onOpen: (word: string, context: string) => void
  label?: string
}) {
  if (!lookedUp.length) return null
  return (
    <div className="passage-looked-up" aria-label={`${label}查过的词`}>
      <span className="passage-looked-up-label">
        {label}查过 {lookedUp.length} 词
      </span>
      <div className="passage-looked-up-list">
        {lookedUp.map((item) => (
          <button
            key={item.raw}
            type="button"
            className="passage-looked-up-chip"
            onClick={() => onOpen(item.raw, item.context)}
          >
            {item.raw}
          </button>
        ))}
      </div>
    </div>
  )
}
