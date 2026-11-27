import type { OptionId } from '../../../shared/types'
import { IconCheck, IconClose } from '../Icons'

export function OptionRow({
  option,
  selected,
  uncertain,
  checked,
  correctAnswer,
  locked,
  onSelect,
  onUncertain,
}: {
  option: { id: OptionId; text: string }
  selected: OptionId | null
  uncertain: OptionId | null
  checked: boolean
  correctAnswer?: OptionId
  locked: boolean
  onSelect: (id: OptionId) => void
  onUncertain: (id: OptionId) => void
}) {
  const isSelected = selected === option.id
  const isUncertain = uncertain === option.id
  const isCorrect = checked && correctAnswer === option.id
  const isWrong = checked && isSelected && !isCorrect
  const classes = [
    'option-row',
    isSelected ? 'selected' : '',
    isUncertain ? 'uncertain' : '',
    isCorrect ? 'is-correct' : '',
    isWrong ? 'is-wrong' : '',
    locked ? 'locked' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={classes}
      role="radio"
      aria-checked={isSelected}
      tabIndex={locked ? -1 : 0}
      onClick={() => {
        if (!locked) onSelect(option.id)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (!locked) onSelect(option.id)
        }
      }}
    >
      <span className="option-letter">{option.id}</span>
      <span className="option-text">{option.text}</span>
      {checked && isCorrect ? (
        <span className="option-flag correct">
          <IconCheck /> 正确答案
        </span>
      ) : null}
      {checked && isWrong ? (
        <span className="option-flag wrong">
          <IconClose /> 你的选择
        </span>
      ) : null}
      <button
        type="button"
        className={`uncertain-chip${isUncertain ? ' active' : ''}`}
        onClick={(event) => {
          event.stopPropagation()
          if (!locked) onUncertain(option.id)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
        }}
        aria-pressed={isUncertain}
        disabled={locked}
        title={isUncertain ? '作答时标了不确定' : '把这个选项标为不确定'}
      >
        <span className="uncertain-dot" />
        不确定
      </button>
    </div>
  )
}
