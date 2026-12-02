import { useEffect, useState } from 'react'
import { CardHead } from '../ui'
import type { SelfAssessment, SectionPractice } from '../../../shared/types'
import { compareBackTranslation } from '../../lib/backTranslate'
import { checkWriting, pairTranslation } from '../../lib/writingCheck'
import { anchorFor, scoreWriting, writingFeedback } from '../../lib/rubric'
import { WordTokens } from '../PassageReader'
import { IconArrowRight } from '../Icons'
import { ReverseLookup } from './ReverseLookup'
import { readSetting, writeSetting } from '../../lib/storage'

export function SubjectiveWorkspace({
  section,
  value,
  onChange,
  status,
  wordCount,
  assessment,
  activeWord,
  onWordClick,
  onSaveAssessment,
  onSubmit,
  level = 'cet6',
}: {
  section: SectionPractice
  value: string
  onChange: (value: string) => void
  status: 'idle' | 'saving' | 'saved' | 'error'
  wordCount: number
  assessment: SelfAssessment | null
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSaveAssessment: (input: { scores: Record<string, number>; note: string }) => Promise<void>
  onSubmit: () => void
  /** 四级作文 120 词、六级 150 词，反馈里的目标字数跟着走 */
  level?: 'cet4' | 'cet6'
}) {
  const isWriting = section.type === 'writing'
  const submitted = section.submitted
  const criteria = isWriting
    ? [
        ['content', '内容完成'],
        ['organization', '结构连贯'],
        ['language', '语言表达'],
      ]
    : [
        ['accuracy', '准确'],
        ['fluency', '通顺'],
      ]
  const [scores, setScores] = useState<Record<string, number>>(() => assessment?.scores || {})
  const [note, setNote] = useState(() => assessment?.note || '')
  const [savingReview, setSavingReview] = useState(false)
  const [reviewStatus, setReviewStatus] = useState<'idle' | 'saved' | 'error'>(
    assessment ? 'saved' : 'idle',
  )

  useEffect(() => {
    setScores(assessment?.scores || {})
    setNote(assessment?.note || '')
    setReviewStatus(assessment ? 'saved' : 'idle')
  }, [section.id, assessment])

  const complete = criteria.every(([key]) => Boolean(scores[key]))
  const written = (section.response || value || '').trim()
  const review = submitted && isWriting ? checkWriting(written) : null
  // 作文反馈按级别看目标字数：四级 120 词、六级 150 词。
  const feedback = review ? writingFeedback(review, level) : []
  // 三维参考分：只把体检数字映射到 1–5 档，界面上明确写「不是阅卷」
  const estimated = review ? scoreWriting(review, level, section.passage || '', written) : null
  // 逐句回译的草稿：存本地，换页回来还在（不写服务端，回译是给自己看的）
  // 用 effect 载入而不是 useState 初始化函数——页面首帧时 section 可能还是上一节的，
  // 初始化函数只会跑一次，换节时会读到旧稿子。
  const [backDrafts, setBackDrafts] = useState<Record<number, string>>({})
  // 回译默认收起：五个输入框铺在参考译文里太吵，点一下才展开。
  const [backOpen, setBackOpen] = useState<Record<number, boolean>>({})
  useEffect(() => {
    try {
      const raw = readSetting(`es:back:${section.id}`)
      setBackDrafts(raw ? (JSON.parse(raw) as Record<number, string>) : {})
    } catch {
      setBackDrafts({})
    }
  }, [section.id])
  const saveBackDraft = (index: number, text: string) => {
    const next = { ...backDrafts, [index]: text }
    setBackDrafts(next)
    writeSetting(`es:back:${section.id}`, JSON.stringify(next))
  }

  const pairs =
    submitted && !isWriting && section.meta.reference
      ? pairTranslation(section.passage || '', section.meta.reference)
      : []

  const saveReview = async () => {
    if (!complete) return
    setSavingReview(true)
    setReviewStatus('idle')
    try {
      await onSaveAssessment({ scores, note: note.trim() })
      setReviewStatus('saved')
    } catch {
      setReviewStatus('error')
    } finally {
      setSavingReview(false)
    }
  }
  const statusText =
    status === 'saving'
      ? '草稿保存中…'
      : status === 'error'
        ? '草稿保存失败'
        : status === 'saved'
          ? '草稿已保存'
          : '自动保存'

  // 作文的 meta.title 是题干开头的一份截断拷贝（128 套全是这样），
  // 直接当标题渲染就会「标题 = 正文前 90 字」，而且截在半个词上（…that beg）。
  // 只在它确实不是正文开头时才算标题。
  const rawTitle = (section.meta.title || '').trim()
  const rawBody = (section.passage || '').trim()
  const heading = rawTitle && !rawBody.startsWith(rawTitle.slice(0, Math.min(rawTitle.length, 48)))
    ? rawTitle
    : ''

  return (
    <div className="subjective-workspace">
      <article className="card subjective-prompt-card">
        {/* 保存状态只在吸顶工具栏显示一次；这里只在写失败时补一句，免得用户看不见 */}
        <CardHead
          eyebrow={<>{isWriting ? 'WRITING · 30 MINUTES' : 'TRANSLATION · 30 MINUTES'}</>}
          aside={
            status === 'error' ? <span className="subjective-status">{statusText}</span> : undefined
          }
        />
        {isWriting ? (
          <>
            {heading ? <h2>{heading}</h2> : null}
            {section.meta.opening ? (
              <blockquote className="writing-opening">
                “<WordTokens
                  text={section.meta.opening}
                  context={section.meta.opening}
                  activeWord={activeWord}
                  onWordClick={onWordClick}
                  keyPrefix="opening"
                />”
              </blockquote>
            ) : null}
            <p className="subjective-prompt">
              <WordTokens
                text={section.passage}
                context={section.passage}
                activeWord={activeWord}
                onWordClick={onWordClick}
                keyPrefix="prompt"
              />
            </p>
            {section.meta.materials?.length ? (
              <ul className="writing-materials">
                {section.meta.materials.map((item, index) => (
                  <li key={index}>
                    <WordTokens
                      text={item}
                      context={item}
                      activeWord={activeWord}
                      onWordClick={onWordClick}
                      keyPrefix={`material-${index}`}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="micro-note">建议 150–200 词。先写草稿，提交前可以反复修改。</p>
          </>
        ) : (
          <>
            <h2>把下面这段中文译成英文</h2>
            <div className="translation-source">
              {section.passage.split(/\n{2,}/).map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
            <ReverseLookup />
            <p className="micro-note">翻译没有唯一答案。提交后可以对照参考译文（如果这套卷有）。</p>
          </>
        )}
      </article>

      <article className="card subjective-editor-card">
        <div className="subjective-editor-head">
          <div>
            <span className="eyebrow">YOUR {isWriting ? 'ESSAY' : 'TRANSLATION'}</span>
            <span className="muted small">{wordCount} words</span>
          </div>
          {submitted ? <span className="result-badge known">已提交</span> : null}
        </div>
        <label className="sr-only" htmlFor={`subjective-editor-${section.id}`}>
          {`${isWriting ? '作文' : '翻译'}输入框`}
        </label>
        <textarea
          id={`subjective-editor-${section.id}`}
          className="subjective-editor"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          readOnly={submitted}
          placeholder={
            isWriting
              ? '从这里开始写。你的草稿会自动保存…'
              : 'Write your translation here. Your draft saves automatically…'
          }
          spellCheck={false}
        />
        {!submitted ? (
          <div className="subjective-actions">
            <span className="muted small">
              {isWriting && wordCount < 150 ? `还差 ${150 - wordCount} 词到建议下限` : '准备好了再提交'}
            </span>
            <button className="btn btn-primary" onClick={onSubmit}>
              提交{isWriting ? '作文' : '翻译'} <IconArrowRight />
            </button>
          </div>
        ) : (
          <p className="micro-note">
            本节已经提交。
            {isWriting
              ? section.meta.model
                ? '下方是参考范文，可以对照结构与用词。'
                : '原始资料未提供范文，可以回看自己的作文。'
              : section.meta.reference
                ? '下方是参考译文，可以逐句对照。'
                : '原始资料未提供参考译文，可以回看自己的译文。'}
          </p>
        )}
      </article>

      {submitted ? (
        <article className="card self-review-card">
          <CardHead eyebrow="SELF REVIEW" aside={<span className="muted small">不自动评分，自己核对</span>} />
          <h3>给自己打个分</h3>
          <p className="muted small">按 1–5 分评价这次{isWriting ? '作文' : '翻译'}，保存后会留在这次作答里。</p>
          <div className="self-review-rows">
            {criteria.map(([key, label]) => (
              <div className="self-review-row" key={key}>
                <span>{label}</span>
                <div className="rating-scale" role="radiogroup" aria-label={label}>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={scores[key] === value}
                      className={`rating-dot${scores[key] === value ? ' active' : ''}`}
                      onClick={() => {
                        setScores((current) => ({ ...current, [key]: value }))
                        setReviewStatus('idle')
                      }}
                    >
                      {value}
                    </button>
                  ))}
                </div>
                {anchorFor(key, scores[key] ?? 0) ? (
                  <small className="rating-anchor">{anchorFor(key, scores[key] ?? 0)}</small>
                ) : (
                  <small className="rating-anchor muted">点一个分数，这里会说明这一档大概长什么样。</small>
                )}
              </div>
            ))}
          </div>
          <label className="self-review-note">
            <span>一句话复盘</span>
            <textarea
              value={note}
              onChange={(event) => {
                setNote(event.target.value)
                setReviewStatus('idle')
              }}
              maxLength={500}
              placeholder="这次最想改哪一处？"
            />
          </label>
          <div className="self-review-actions">
            <span className={`review-status ${reviewStatus}`}>
              {reviewStatus === 'saved'
                ? '已保存'
                : reviewStatus === 'error'
                  ? '保存失败'
                  : savingReview
                    ? '保存中…'
                    : complete
                      ? '待保存'
                      : '先完成五项/三项评分'}
            </span>
            <button
              className="btn btn-primary small"
              onClick={saveReview}
              disabled={!complete || savingReview}
            >
              {savingReview ? '保存中…' : '保存自评'}
            </button>
          </div>
        </article>
      ) : null}

      {review ? (
        <article className="card writing-check">
          <CardHead
            eyebrow="WRITING CHECK"
            aside={
              <span className="muted small">
                {review.sentences} 句 · 平均 {review.avgSentence} 词
              </span>
            }
          />
          <div className="writing-stats">
            <span>
              <strong>{review.words}</strong>词
            </span>
            <span>
              <strong>{review.paragraphs}</strong>段
            </span>
            <span>
              <strong>{review.longSentences}</strong>个长句
            </span>
          </div>
          {review.connectives.length ? (
            <p className="writing-connectives">
              {review.connectives.map((item) => (
                <span className="writing-chip" key={item}>
                  {item}
                </span>
              ))}
            </p>
          ) : null}
          {estimated ? (
            <div className="writing-dimensions">
              <div className="writing-dimensions-head">
                <span>三维参考分</span>
                <span className="writing-dimensions-total">
                  {estimated.total} / {estimated.max}
                </span>
              </div>
              <ul>
                {estimated.dimensions.map((item) => (
                  <li key={item.key} className={`writing-dimension dim-${item.key}`}>
                    <span className="writing-dimension-label">{item.label}</span>
                    <span className="writing-dimension-score">
                      {item.score}
                      <small>/5</small>
                    </span>
                    <span className="writing-dimension-body">
                      <span className="writing-dimension-anchor">{item.anchor}</span>
                      {item.evidence.map((line) => (
                        <span className="writing-dimension-evidence" key={line}>
                          · {line}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="writing-dimensions-note">{estimated.disclaimer}</p>
            </div>
          ) : null}
          {feedback.length ? (
            <ul className="writing-feedback">
              {feedback.map((item) => (
                <li key={item.text} className={item.tone}>
                  {item.text}
                </li>
              ))}
            </ul>
          ) : null}
          {review.flags.length ? (
            <ul className="writing-flags">
              {review.flags.map((flag) => (
                <li key={flag.text} className={flag.level}>
                  {flag.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">结构上没发现明显问题，接下来对照范文看看表达。</p>
          )}
        </article>
      ) : null}

      {submitted && !isWriting && (section.meta.scoring || section.meta.glossary?.length) ? (
        <article className="card translation-notes">
          <CardHead eyebrow="HOW THIS VERSION WAS BUILT" aside={<span className="muted small">逐句怎么译的</span>} />
          {section.meta.scoring ? (
            <div className="translation-scoring">
              {(
                [
                  ['cohesion', '衔接'],
                  ['global', '整体'],
                  ['tense', '时态'],
                ] as const
              ).map(([key, label]) =>
                section.meta.scoring?.[key] ? (
                  <details key={key} className="scoring-row">
                    <summary>{label}</summary>
                    <p>{section.meta.scoring?.[key]}</p>
                  </details>
                ) : null,
              )}
            </div>
          ) : null}
          {section.meta.glossary?.length ? (
            <ol className="translation-glossary">
              {section.meta.glossary.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ol>
          ) : null}
        </article>
      ) : null}

      {submitted && isWriting && section.meta.model ? (
        <article className="card reference-card">
          <CardHead
            eyebrow="MODEL ESSAY"
            aside={
              <span className="muted small">
                            {section.meta.model.split(/\s+/).filter(Boolean).length} words
                          </span>
            }
          />
          <p>
            <WordTokens
              text={section.meta.model}
              context={section.meta.model}
              activeWord={activeWord}
              onWordClick={onWordClick}
              keyPrefix="model"
            />
          </p>
        </article>
      ) : null}

      {submitted && !isWriting && section.meta.reference ? (
        <article className="card reference-card">
          <CardHead eyebrow="REFERENCE TRANSLATION" aside={<span className="muted small">逐句对照</span>} />
          {pairs.length > 1 ? (
            <ol className="translation-pairs">
              {pairs.map((pair, index) => (
                <li key={index}>
                  <p className="tp-zh">{pair.zh}</p>
                  <p className="tp-en">
                    <WordTokens
                      text={pair.en}
                      context={pair.en}
                      activeWord={activeWord}
                      onWordClick={onWordClick}
                      keyPrefix={`ref-${index}`}
                    />
                  </p>
                  {backOpen[index] || (backDrafts[index] ?? '').trim() ? (
                  <div className="tp-back">
                    <span className="tp-back-label">回译</span>
                    <input
                      className="tp-back-input"
                      type="text"
                      value={backDrafts[index] ?? ''}
                      aria-label={`回译第 ${index + 1} 句`}
                      placeholder="不看英文，把这句译回去（只比对关键词，不打分）"
                      onChange={(event) => saveBackDraft(index, event.target.value)}
                    />
                    {(() => {
                      const draft = (backDrafts[index] ?? '').trim()
                      if (draft.length < 2) return null
                      const result = compareBackTranslation(draft, pair.en)
                      return (
                        <p className="tp-back-result">
                          参考句关键词写到 {Math.round(result.score * 100)}%
                          {result.missing.length
                            ? ` · 还缺：${result.missing.join('、')}`
                            : ' · 关键词都写到了'}
                        </p>
                      )
                    })()}
                  </div>
                  ) : (
                    <button
                      type="button"
                      className="tp-back-open"
                      onClick={() => setBackOpen((prev) => ({ ...prev, [index]: true }))}
                    >
                      回译这句
                    </button>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p>
              <WordTokens
                text={section.meta.reference}
                context={section.meta.reference}
                activeWord={activeWord}
                onWordClick={onWordClick}
                keyPrefix="reference"
              />
            </p>
          )}
          {section.meta.keyPoints?.length ? (
            <div className="key-points">
              <span className="eyebrow">KEY POINTS</span>
              <ul>
                {section.meta.keyPoints.map((point, index) => <li key={index}>{point}</li>)}
              </ul>
            </div>
          ) : null}
        </article>
      ) : null}
    </div>
  )
}
