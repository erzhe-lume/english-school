import { useEffect, useState } from 'react'
import { CardHead } from '../ui'
import type { SelfAssessment, SectionPractice } from '../../../shared/types'
import { IconArrowRight, IconCheck, IconClock } from '../Icons'

export function SubjectiveWorkspace({
  section,
  value,
  onChange,
  status,
  wordCount,
  assessment,
  onSaveAssessment,
  onSubmit,
}: {
  section: SectionPractice
  value: string
  onChange: (value: string) => void
  status: 'idle' | 'saving' | 'saved' | 'error'
  wordCount: number
  assessment: SelfAssessment | null
  onSaveAssessment: (input: { scores: Record<string, number>; note: string }) => Promise<void>
  onSubmit: () => void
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

  return (
    <div className="subjective-workspace">
      <article className="card subjective-prompt-card">
        <CardHead
          eyebrow={<>{isWriting ? 'WRITING · 30 MINUTES' : 'TRANSLATION · 30 MINUTES'}</>}
          aside={
            <span className="subjective-status">
                        {status === 'saved' ? <IconCheck /> : <IconClock />}
                        {statusText}
                      </span>
          }
        />
        {isWriting ? (
          <>
            {section.meta.title ? <h2>{section.meta.title}</h2> : null}
            {section.meta.opening ? (
              <blockquote className="writing-opening">“{section.meta.opening}”</blockquote>
            ) : null}
            <p className="subjective-prompt">{section.passage}</p>
            {section.meta.materials?.length ? (
              <ul className="writing-materials">
                {section.meta.materials.map((item, index) => <li key={index}>{item}</li>)}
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
        <textarea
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
          <p>{section.meta.model}</p>
        </article>
      ) : null}

      {submitted && !isWriting && section.meta.reference ? (
        <article className="card reference-card">
          <CardHead eyebrow="REFERENCE TRANSLATION" />
          <p>{section.meta.reference}</p>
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
