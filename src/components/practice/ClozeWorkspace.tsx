import { useEffect, useMemo, useState } from 'react'
import { CardHead } from '../ui'
import type { ParagraphPair, QuestionPractice, SectionPractice } from '../../../shared/types'
import { IconArrowRight, IconEye } from '../Icons'
import { PassageBody, WordTokens } from '../PassageReader'
import { translationCoverage, translationHint } from '../../lib/translationState'
import { LookedUpChips } from './LookedUpChips'
import type { LookedUpWord } from './useLookupPanel'

function explainLine(explanation: QuestionPractice['explanation']): string[] {
  if (!explanation) return []
  return [explanation.why, explanation.trap].filter((line): line is string => Boolean(line))
}

export function ClozeWorkspace({
  section,
  activeWord,
  onWordClick,
  onSelect,
  onUncertain,
  onSubmit,
  lookedUp = [],
  onOpenLookup,
  onSentenceClick,
}: {
  section: SectionPractice
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSelect: (question: QuestionPractice, option: string) => void
  onUncertain: (question: QuestionPractice, option: string) => void
  onSubmit: () => void
  onSentenceClick?: (sentence: { en: string; zh: string }) => void
  lookedUp?: LookedUpWord[]
  onOpenLookup?: (word: string, context: string) => void
}) {
  const [showTranslation, setShowTranslation] = useState(section.submitted)
  const questions = useMemo(
    () => new Map(section.questions.map((question) => [question.no, question])),
    [section.questions],
  )
  // meta.bank 缺省时 || [] 每次渲染都会造新数组，直接当依赖会让 Map 每帧重建
  const bank = useMemo(() => section.meta.bank ?? [], [section.meta.bank])
  const bankById = useMemo(() => new Map(bank.map((option) => [option.id, option])), [bank])
  const answered = section.questions.filter((question) => question.selected).length
  const paragraphs = useMemo<ParagraphPair[]>(() => {
    if (section.paragraphs.length) return section.paragraphs
    return section.passage
      .split(/\n\s*\n/)
      .map((en) => ({ en, zh: '' }))
      .filter((paragraph) => paragraph.en.trim())
  }, [section.paragraphs, section.passage])
  const coverage = translationCoverage(paragraphs, section.submitted, 'sentence')
  const hasTranslation = coverage.hasAny

  useEffect(() => {
    if (section.submitted) setShowTranslation(true)
  }, [section.submitted])


  const renderParagraph = (text: string, keyPrefix: string) => {
    // 题库的选词正文把空写成 __26__，抽取版写成裸 26，两种都要认
    const parts = text.split(/(_{1,}\s*(?:2[6-9]|3[0-5])\s*_{1,}|\b(?:2[6-9]|3[0-5])\b)/g)
    return parts.map((part, index) => {
      const no = Number(part.replace(/[^0-9]/g, ''))
      const question = questions.get(no)
      if (!question) {
        return (
          <WordTokens
            key={`${keyPrefix}-${index}`}
            text={part}
            context={text}
            activeWord={activeWord}
            onWordClick={onWordClick}
                        keyPrefix={`${keyPrefix}-${index}`}
          />
        )
      }

      const selected = question.selected || ''
      const correctLetter = question.correctAnswer

      if (section.submitted) {
        const correctOption = correctLetter ? bankById.get(correctLetter) : undefined
        const selectedOption = selected ? bankById.get(selected) : undefined
        const correctText = correctOption?.text || correctLetter || ''
        // 三态：没作答的空既不是对也不是错，涂成错误色会让人以为「我选错了」，
        // 而实际上那 2 个空根本没碰过（10 个空漏 2 个是最常见的操作）。
        const state = !selected ? 'blank' : question.isCorrect ? 'correct' : 'wrong'
        const review = question.isCorrect
          ? `第 ${no} 空，正确：${correctText}`
          : selected
            ? `第 ${no} 空，正确答案 ${correctText}，你选 ${selectedOption?.text || selected}`
            : `第 ${no} 空，正确答案 ${correctText}，未作答`

        return (
          <span className={`cloze-blank cloze-blank-filled ${state}`} key={`${keyPrefix}-${index}`}>
            <span className={`cloze-filled-word ${state}`} title={review} aria-label={review}>
              {correctText}
            </span>
            {question.uncertain ? (
              <span className="blank-uncertain-flag" title="你标记过不确定">
                不确定
              </span>
            ) : null}
          </span>
        )
      }

      return (
        <span className="cloze-blank" key={`${keyPrefix}-${index}`}>
          <span className="cloze-select">
            <select
              value={selected}
              onChange={(event) => onSelect(question, event.target.value)}
              aria-label={`第 ${no} 空，选择单词`}
            >
              <option value="">第 {no} 空</option>
              {bank.map((option) => (
                <option value={option.id} key={option.id}>
                  {option.text}
                </option>
              ))}
            </select>
          </span>
          <button
            type="button"
            className={`blank-uncertain${question.uncertain ? ' active' : ''}`}
            onClick={() => onUncertain(question, selected)}
            disabled={!selected}
            aria-pressed={Boolean(question.uncertain)}
            title="标记这个空为不确定"
          >
            ?
          </button>
        </span>
      )
    })
  }

  return (
    <div className="cloze-workspace">
      <article className="card cloze-passage-card">
        <CardHead
          eyebrow="CLOZE · 10 BLANKS"
          aside={
            <span className="cloze-head-tools">
              <span className="muted small">
                {section.submitted
                  ? `答对 ${section.correctCount} / ${section.totalCount}`
                  : `${answered} / ${section.questions.length} 已选`}
              </span>
              {coverage.state === 'ready' ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setShowTranslation((value) => !value)}
                >
                  <IconEye />
                  {showTranslation ? '收起句译' : '精读 · 句译'}
                </button>
              ) : (
                <span className="micro-note">
                  {coverage.state === 'locked'
                    ? '提交本节后才能看句译'
                    : translationHint(coverage, '中文对照')}
                </span>
              )}
            </span>
          }
        />
        <p className="cloze-instructions">
          {section.instructions}
          <span className="muted">
            {' '}
            {hasTranslation
              ? '点击单词查义；提交后可划选整句看中文对照。'
              : '点击单词查义；这套卷子没有提供中文对照。'}
          </span>
        </p>
        <PassageBody
          paragraphs={paragraphs}
          showTranslation={section.submitted && showTranslation && coverage.hasAny}
          onSentenceClick={onSentenceClick}
          activeWord={activeWord}
          onWordClick={onWordClick}
          className="cloze-passage"
          paragraphClassName="cloze-paragraph-pair"
          textClassName="cloze-paragraph"
          renderSegment={renderParagraph}
          translationLayout="paired"
        />
        {onOpenLookup ? <LookedUpChips lookedUp={lookedUp} onOpen={onOpenLookup} /> : null}
      </article>

      <aside className="card cloze-bank-card">
        <CardHead eyebrow="WORD BANK" aside={<span className="muted small">每个词最多用一次</span>} />
        <div className="cloze-bank">
          {bank.map((option) => (
            <span
              className={`bank-item${section.questions.some((question) => question.selected === option.id) ? ' used' : ''}`}
              key={option.id}
            >
              <strong>{option.id}</strong>
              {/* 词库里 15 个候选词是最该能查的地方：8 个不认识还怎么选。 */}
              <WordTokens
                text={option.text}
                context={option.text}
                activeWord={activeWord}
                onWordClick={onWordClick}
                keyPrefix={`bank-${option.id}`}
              />
            </span>
          ))}
        </div>
        {!section.submitted ? (
          <div className="cloze-submit">
            <button className="btn btn-primary" onClick={onSubmit}>
              提交本节 <IconArrowRight />
            </button>
            <p className="micro-note">提交后会锁定答案，并给出每个空的解析。</p>
          </div>
        ) : (
          <div className="cloze-explanations">
            <span className="eyebrow">EXPLANATIONS</span>
            {section.questions.map((question) => {
              const lines = explainLine(question.explanation)
              const correct = question.correctAnswer ? bankById.get(question.correctAnswer) : undefined
              const chosen = question.selected ? bankById.get(question.selected) : undefined
              return (
                <details key={question.id}>
                  <summary>
                    第 {question.no} 空 · 答案 {question.correctAnswer}
                    {correct ? ` · ${correct.text}` : ''}
                    {question.isCorrect
                      ? ' · 答对'
                      : chosen
                        ? ` · 你选 ${question.selected} · ${chosen.text}`
                        : ' · 未作答'}
                  </summary>
                  {lines.map((line, index) => <p key={index}>{line}</p>)}
                </details>
              )
            })}
          </div>
        )}
      </aside>
    </div>
  )
}
