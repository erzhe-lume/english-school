import { useEffect, useState } from 'react'
import { CardHead } from '../ui'
import type { ParagraphPair, QuestionPractice, SectionPractice } from '../../../shared/types'
import { IconArrowRight, IconEye } from '../Icons'
import { PassageBody, WordTokens } from '../PassageReader'
import { translationCoverage, translationHint } from '../../lib/translationState'
import { LookedUpChips } from './LookedUpChips'
import type { LookedUpWord } from './useLookupPanel'

export function MatchingWorkspace({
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
  const paragraphs = section.meta.paragraphs || []
  const pairs: ParagraphPair[] = section.paragraphs.length
    ? section.paragraphs
    : paragraphs.map((paragraph) => ({ en: paragraph.text, zh: '' }))
  // 正文渲染走 PassageBody，需要「段落 + 中文 + 句子」三者合在一起。
  const bodyParagraphs: ParagraphPair[] = paragraphs.map((paragraph, index) => ({
    en: paragraph.text,
    zh: pairs[index]?.zh || '',
    sentences: pairs[index]?.sentences,
  }))
  const answered = section.questions.filter((question) => question.selected).length
  // 以前用 introZh（文章标题的中译）冒充「正文有中文」，按钮亮着、点下去只有一行标题。
  // 现在与仔细阅读共用同一套三态判定：过半段落有中文才给按钮，否则直说没有。
  const coverage = translationCoverage(bodyParagraphs, section.submitted, 'paragraph')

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
              {coverage.state === 'ready' ? (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setShowTranslation((value) => !value)}
                >
                  <IconEye />
                  {showTranslation ? '收起段译' : '精读 · 段译'}
                </button>
              ) : (
                <span className="micro-note">
                  {coverage.state === 'locked' ? '提交本节后才能看段译' : translationHint(coverage)}
                </span>
              )}
            </span>
          }
        />
        <p className="cloze-instructions">
          {section.instructions}
          <span className="muted">
            {' '}
            {coverage.hasAny
              ? '点击单词查义；提交后中文贴在各段下，也可划选整句单独查看。'
              : '点击单词查义；这套卷子没有提供中文对照。'}
          </span>
        </p>
        {section.meta.intro ? <h2 className="matching-title">{section.meta.intro}</h2> : null}
        {showTranslation && section.meta.introZh ? (
          <div className="paragraph-translation matching-intro-translation">
            <span className="zh-mark">中</span>
            <p>{section.meta.introZh}</p>
          </div>
        ) : null}
        <PassageBody
          paragraphs={bodyParagraphs}
          showTranslation={section.submitted && showTranslation}
          activeWord={activeWord}
          onWordClick={onWordClick}
          onSentenceClick={onSentenceClick}
          className="matching-passage"
          paragraphClassName="matching-paragraph"
          copyClassName="matching-paragraph-copy"
          renderParagraphStart={(_paragraph, index) => (
            <span className="paragraph-label">{paragraphs[index]?.id}</span>
          )}
        />
        {onOpenLookup ? <LookedUpChips lookedUp={lookedUp} onOpen={onOpenLookup} /> : null}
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
                <p>
                  <strong>{question.no}</strong>
                  <WordTokens
                    text={question.stem}
                    context={question.stem}
                    activeWord={activeWord}
                    onWordClick={onWordClick}
                    keyPrefix={`stem-${question.id}`}
                  />
                </p>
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
