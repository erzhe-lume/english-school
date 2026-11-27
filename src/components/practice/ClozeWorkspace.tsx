import { useEffect, useMemo, useState } from 'react'
import { CardHead } from '../ui'
import type { ReactNode } from 'react'
import type { ParagraphPair, QuestionPractice, SectionPractice } from '../../../shared/types'
import { IconArrowRight, IconEye } from '../Icons'
import { WordTokens } from '../PassageReader'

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
}: {
  section: SectionPractice
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSelect: (question: QuestionPractice, option: string) => void
  onUncertain: (question: QuestionPractice, option: string) => void
  onSubmit: () => void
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
  const hasTranslation = paragraphs.some((paragraph) => paragraph.zh)

  useEffect(() => {
    if (section.submitted) setShowTranslation(true)
  }, [section.submitted])


  const renderSentenceSpans = (paragraph: (typeof paragraphs)[number], paragraphIndex: number) => {
    const sentences = paragraph.sentences || []
    if (!sentences.length) return null
    const nodes: ReactNode[] = []
    let cursor = 0
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index]
      const at = paragraph.en.indexOf(sentence.en, cursor)
      if (at < 0) return null
      if (at > cursor) {
        nodes.push(<span key={`gap-${index}`}>{paragraph.en.slice(cursor, at)}</span>)
      }
      nodes.push(
        <span
          className="sentence-segment"
          data-sentence-en={sentence.en}
          data-sentence-zh={sentence.zh || undefined}
          key={`sentence-${index}`}
        >
          {renderParagraph(sentence.en, `${paragraphIndex}-${index}`)}
        </span>,
      )
      cursor = at + sentence.en.length
    }
    if (cursor < paragraph.en.length) {
      nodes.push(<span key="tail">{paragraph.en.slice(cursor)}</span>)
    }
    return nodes
  }

  const renderParagraph = (text: string, keyPrefix: string) => {
    const parts = text.split(/(\b(?:2[6-9]|3[0-5])\b)/g)
    return parts.map((part, index) => {
      const no = Number(part)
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
        const state = question.isCorrect ? 'correct' : 'wrong'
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
                        {section.submitted && hasTranslation ? (
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => setShowTranslation((value) => !value)}
                          >
                            <IconEye />
                            {showTranslation ? '收起句译' : '精读 · 句译'}
                          </button>
                        ) : null}
                      </span>
          }
        />
        <p className="cloze-instructions">
          {section.instructions}
          <span className="muted"> 点击单词查义；提交后可划选整句看中文对照。</span>
        </p>
        <div className="cloze-passage">
          {paragraphs.map((paragraph, paragraphIndex) => (
            <div className="cloze-paragraph-pair" key={paragraphIndex}>
              {showTranslation && paragraph.sentences?.length ? (
                <div className="cloze-sentence-list">
                  {paragraph.sentences.map((sentence, sentenceIndex) => (
                    <div className="cloze-sentence-pair" key={sentenceIndex}>
                      <p
                        className="cloze-sentence-en"
                        data-sentence-en={sentence.en}
                        data-sentence-zh={sentence.zh || undefined}
                      >
                        {renderParagraph(sentence.en, `${paragraphIndex}-${sentenceIndex}`)}
                      </p>
                      <p className="cloze-sentence-zh">{sentence.zh}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <p
                    className="cloze-paragraph"
                    data-paragraph-zh={paragraph.zh || undefined}
                  >
                    {renderSentenceSpans(paragraph, paragraphIndex) ||
                      renderParagraph(paragraph.en, String(paragraphIndex))}
                  </p>
                  {showTranslation && !paragraph.sentences?.length && paragraph.zh ? (
                    <div className="paragraph-translation">
                      <span className="zh-mark">中</span>
                      <p>{paragraph.zh}</p>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ))}
        </div>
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
              {option.text}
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
