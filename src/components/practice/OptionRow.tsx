import { useEffect, useRef, useState } from 'react'
import type { OptionId } from '../../../shared/types'
import { api } from '../../api'
import { IconCheck, IconClose } from '../Icons'
import { WordTokens } from '../PassageReader'

interface GlossItem {
  word: string
  phonetic: string
  pos: string
  meaningCn: string
  found: boolean
}

const WORD_RE = /[A-Za-z][A-Za-z'’-]*/g

// 触摸设备上选项里的词按钮本来就被 CSS 关掉了点击（`@media (hover: none) and (pointer: coarse)`
// 里 `.option-text .word-token { pointer-events: none }`，原因见 AGENTS：手指落点几乎必然在某
// 个词上，不拦掉就会「点选项弹出词典、答案没记上」）。既然点不到，就不该建 —— 100 个选项
// 一次要建近 300 个按钮，切小节时这笔开销落在最需要快的那一帧上。
let coarsePointer: boolean | null = null
function isCoarsePointer(): boolean {
  if (coarsePointer === null) {
    coarsePointer =
      typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches
  }
  return coarsePointer
}

export function OptionRow({
  option,
  selected,
  uncertain,
  checked,
  correctAnswer,
  locked,
  onSelect,
  onUncertain,
  onWordClick,
}: {
  option: { id: OptionId; text: string }
  selected: OptionId | null
  uncertain: OptionId | null
  checked: boolean
  correctAnswer?: OptionId
  locked: boolean
  onSelect: (id: OptionId) => void
  onUncertain: (id: OptionId) => void
  onWordClick?: (word: string, sentence: string, paragraph: string) => void
}) {
  const [glossOpen, setGlossOpen] = useState(false)
  const [glossLoading, setGlossLoading] = useState(false)
  const [glossItems, setGlossItems] = useState<GlossItem[]>([])
  const [glossError, setGlossError] = useState('')
  // 列表里 OptionRow 只按 A–D 复用到下一题（换题时组件实例是同一个），
  // 「词义」面板的状态却是本地的：不跟着题干清，切到下一题会继续显示上一题的词义。
  const glossTextRef = useRef(option.text)
  useEffect(() => {
    glossTextRef.current = option.text
    setGlossOpen(false)
    setGlossLoading(false)
    setGlossItems([])
    setGlossError('')
  }, [option.text])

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

  const words = Array.from(new Set((option.text.match(WORD_RE) || []).map((word) => word.toLowerCase())))

  async function toggleGloss(event: React.MouseEvent) {
    event.stopPropagation()
    if (glossOpen) {
      setGlossOpen(false)
      return
    }
    setGlossOpen(true)
    if (glossItems.length > 0 || words.length === 0) return
    // 请求回来时这一行可能已经换成下一题的选项了：认一下题干再落状态，
    // 否则回包晚一步就把上一题的词义贴到新题上。
    const askedFor = option.text
    setGlossLoading(true)
    setGlossError('')
    try {
      const result = await api.words.gloss(words)
      if (glossTextRef.current !== askedFor) return
      setGlossItems(result.items)
    } catch (error) {
      if (glossTextRef.current !== askedFor) return
      setGlossError(error instanceof Error ? error.message : '词义暂时取不到')
    } finally {
      if (glossTextRef.current === askedFor) setGlossLoading(false)
    }
  }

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
      <span className="option-text">
        {onWordClick && !isCoarsePointer() ? (
          <WordTokens
            text={option.text}
            context={option.text}
            onWordClick={onWordClick}
            keyPrefix={`option-${option.id}`}
            stopPropagation
          />
        ) : (
          option.text
        )}
      </span>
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
        className={`option-gloss-toggle${glossOpen ? ' active' : ''}`}
        onClick={toggleGloss}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
        }}
        aria-expanded={glossOpen}
        aria-label={`看选项 ${option.id} 的逐词词义`}
        title="逐词词义（不是整句翻译）"
      >
        词义
      </button>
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
      {glossOpen ? (
        <div className="option-gloss" onClick={(event) => event.stopPropagation()}>
          {glossLoading ? <span className="option-gloss-hint">查词义…</span> : null}
          {glossError ? <span className="option-gloss-hint error">{glossError}</span> : null}
          {!glossLoading && !glossError ? (
            <ul className="option-gloss-list">
              {glossItems.map((item) => (
                <li key={item.word} className={item.found ? '' : 'missing'}>
                  <span className="option-gloss-word">{item.word}</span>
                  {item.phonetic ? <span className="option-gloss-phonetic">{item.phonetic}</span> : null}
                  <span className="option-gloss-meaning">{item.meaningCn || '词典暂未收录'}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
