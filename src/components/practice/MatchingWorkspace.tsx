import { useEffect, useState } from 'react'
import { CardHead } from '../ui'
import type { ReactNode } from 'react'
import type { ParagraphPair, QuestionPractice, SectionPractice } from '../../../shared/types'
import { IconArrowRight, IconEye } from '../Icons'
import { WordTokens } from '../PassageReader'

export function MatchingWorkspace({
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
  const paragraphs = section.meta.paragraphs || []
  const pairs: ParagraphPair[] = section.paragraphs.length
    ? section.paragraphs
    : paragraphs.map((paragraph) => ({ en: paragraph.text, zh: '' }))
  const answered = section.questions.filter((question) => question.selected).length
  const hasTranslation = Boolean(section.meta.introZh) || pairs.some((pair) => pair.zh)

  const renderParagraphBody = (paragraphIndex: number) => {
    const paragraph = paragraphs[paragraphIndex]
    const sentences = pairs[paragraphIndex]?.sentences || []
    const tokenProps = {
      activeWord,
      onWordClick,
    }
    if (!sentences.length) {
      return (
        <WordTokens
          text={paragraph.text}
          context={paragraph.text}
          keyPrefix={`p-${paragraphIndex}`}
          {...tokenProps}
        />
      )
    }
    const nodes: ReactNode[] = []
    let cursor = 0
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index]
      const at = paragraph.text.indexOf(sentence.en, cursor)
      if (at < 0) {
        return (
          <WordTokens
            text={paragraph.text}
            context={paragraph.text}
            keyPrefix={`p-${paragraphIndex}`}
            {...tokenProps}
          />
        )
      }
      if (at > cursor) {
        nodes.push(<span key={`gap-${index}`}>{paragraph.text.slice(cursor, at)}</span>)
      }
      nodes.push(
        <span
          className="sentence-segment"
          data-sentence-en={sentence.en}
          data-sentence-zh={sentence.zh || undefined}
          key={`sentence-${index}`}
        >
          <WordTokens
            text={sentence.en}
            context={sentence.en}
            keyPrefix={`${paragraphIndex}-${index}`}
            {...tokenProps}
          />
        </span>,
      )
      cursor = at + sentence.en.length
    }
    if (cursor < paragraph.text.length) {
      nodes.push(<span key="tail">{paragraph.text.slice(cursor)}</span>)
    }
    return nodes
  }

  useEffect(() => {
    if (section.submitted) setShowTranslation(true)
  }, [section.submitted])

  return (
    <div className="matching-workspace">
      <article className="card matching-passage-card">
        <CardHead
          eyebrow={<>MATCHING · A–{paragraphs[paragraphs.length - 1]?.id || 'P'}</>}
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
                            {showTranslation ? '收起段译' : '精读 · 段译'}
                          </button>
                        ) : null}
                      </span>
          }
        />
        <p className="cloze-instructions">
          {section.instructions}
          <span className="muted">
            {' '}点击单词查义；提交后中文贴在各段下，也可划选整句单独查看。
          </span>
        </p>
        {section.meta.intro ? <h2 className="matching-title">{section.meta.intro}</h2> : null}
        {showTranslation && section.meta.introZh ? (
          <div className="paragraph-translation matching-intro-translation">
            <span className="zh-mark">中</span>
            <p>{section.meta.introZh}</p>
          </div>
        ) : null}
        <div className="matching-passage">
          {paragraphs.map((paragraph, index) => (
            <div className="matching-paragraph" key={paragraph.id}>
              <span className="paragraph-label">{paragraph.id}</span>
              <div
                className="matching-paragraph-copy"
                data-paragraph-zh={pairs[index]?.zh || undefined}
              >
                <p>{renderParagraphBody(index)}</p>
                {showTranslation && pairs[index]?.zh ? (
                  <div className="paragraph-translation">
                    <span className="zh-mark">中</span>
                    <p>{pairs[index].zh}</p>
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </article>

      <aside className="card matching-statements-card">
        <CardHead eyebrow="STATEMENTS" aside={<span className="muted small">选择对应段落</span>} />
        <div className="matching-statements">
          {section.questions.map((question) => {
            const selected = question.selected || ''
            const state = question.checked
              ? !selected
                ? 'blank'
                : question.isCorrect
                  ? 'correct'
                  : 'wrong'
              : ''
            return (
              <div className={`matching-statement ${state}`} key={question.id}>
                <p><strong>{question.no}</strong>{question.stem}</p>
                <div className="matching-select-row">
                  <select
                    value={selected}
                    onChange={(event) => onSelect(question, event.target.value)}
                    disabled={section.submitted}
                    aria-label={`第 ${question.no} 题对应段落`}
                  >
                    <option value="">选择段落</option>
                    {paragraphs.map((paragraph) => (
                      <option value={paragraph.id} key={paragraph.id}>{paragraph.id}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`blank-uncertain${question.uncertain ? ' active' : ''}`}
                    onClick={() => onUncertain(question, selected)}
                    disabled={section.submitted || !selected}
                    aria-pressed={Boolean(question.uncertain)}
                    title="标记为不确定"
                  >
                    ?
                  </button>
                  {question.checked && question.correctAnswer ? (
                    <span className="blank-answer">答案 {question.correctAnswer}</span>
                  ) : null}
                </div>
                {question.checked && question.explanation?.why ? (
                  <details>
                    <summary>解析</summary>
                    <p>{question.explanation.why}</p>
                  </details>
                ) : null}
              </div>
            )
          })}
        </div>
        {!section.submitted ? (
          <div className="cloze-submit">
            <button className="btn btn-primary" onClick={onSubmit}>
              提交本节 <IconArrowRight />
            </button>
            <p className="micro-note">提交后锁定答案，并显示每题的正确段落。</p>
          </div>
        ) : null}
      </aside>
    </div>
  )
}
