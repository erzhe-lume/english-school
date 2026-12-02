import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { formatDate } from '../lib/format'
import { anchorFor } from '../lib/rubric'
import { useToast } from '../toast'
import { useCountUp, useRevealGroup } from '../lib/motion'
import type { QuestionPractice, ResultSection } from '../../shared/types'
import { QuadrantGrid } from '../components/Charts'
import { CardHead, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import {
  IconArrowRight,
  IconCheck,
  IconChevronLeft,
  IconClose,
  IconPaper,
} from '../components/Icons'

function questionState(question: QuestionPractice) {
  if (!question.checked) return 'pending'
  if (!question.selected) return 'blank'
  return question.isCorrect ? 'correct' : 'wrong'
}

/** 分项满分是 248.5 / 248.5 / 213，听力与阅读带半分；整数的原样显示，带半分的保留一位。 */
function formatScore(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function ResultSectionCard({
  section,
  attemptId,
}: {
  section: ResultSection
  attemptId: string
}) {
  const isSubjective = section.type === 'writing' || section.type === 'translation'

  return (
    <article className="result-section">
      <div className="result-section-head">
        <div>
          <span className="eyebrow">SECTION {String(section.orderNo).padStart(2, '0')}</span>
          <h2>{section.title}</h2>
        </div>
        {isSubjective ? (
          <Tag tone={section.submitted ? 'warm' : undefined}>
            {section.submitted ? `已保存 · ${section.wordCount || 0} 词` : '未提交'}
          </Tag>
        ) : section.submitted ? (
          <Tag tone="warm">{section.correctCount} / {section.totalCount} 题</Tag>
        ) : (
          <Tag>未提交</Tag>
        )}
      </div>
      {isSubjective ? (
        <div className="subjective-result">
          {section.response ? (
            <blockquote>{section.response}</blockquote>
          ) : (
            <p className="muted">这一节还没有写内容。</p>
          )}
          {section.selfAssessment ? (
            <div className="result-self-review">
              <span className="eyebrow">SELF REVIEW</span>
              <div className="result-self-scores">
                {Object.entries(section.selfAssessment.scores).map(([key, value]) => (
                  <span key={key}>
                    {key === 'content'
                      ? '内容'
                      : key === 'organization'
                        ? '结构'
                        : key === 'language'
                          ? '语言'
                          : key === 'accuracy'
                            ? '准确'
                            : key === 'fluency'
                              ? '通顺'
                              : key}
                    <strong>{value}</strong>/5
                    {anchorFor(key, value) ? (
                      <small className="result-anchor">{anchorFor(key, value)}</small>
                    ) : null}
                  </span>
                ))}
              </div>
              {section.selfAssessment.note ? <p>{section.selfAssessment.note}</p> : null}
            </div>
          ) : (
            <p className="micro-note">这次还没有自评。</p>
          )}
          <Link
            className="text-link"
            to={`/practice/${attemptId}?section=${encodeURIComponent(section.id)}`}
          >
            {section.submitted ? '回看这一节' : '去完成这一节'} <IconArrowRight />
          </Link>
        </div>
      ) : (
      <div className="result-question-list">
        {section.questions.map((question) => {
          const state = questionState(question)
          return (
            <Link
              key={question.id}
              className={`result-question ${state}`}
              to={`/practice/${attemptId}?section=${encodeURIComponent(section.id)}&question=${question.id}`}
            >
              <span className="result-question-no">{String(question.no).padStart(2, '0')}</span>
              <span className="result-question-stem">{question.stem}</span>
              <span className="result-question-state">
                {state === 'correct' ? <><IconCheck /> 对</> : null}
                {state === 'wrong' ? <><IconClose /> 错</> : null}
                {state === 'blank' ? '未答' : null}
                {state === 'pending' ? '待作答' : null}
              </span>
              {question.uncertain ? <span className="result-uncertain">不确定</span> : null}
              <IconArrowRight className="result-arrow" />
            </Link>
          )
        })}
      </div>
      )}
      {!section.submitted && !isSubjective ? (
        <Link className="text-link" to={`/practice/${attemptId}?section=${encodeURIComponent(section.id)}`}>
          继续这一节 <IconArrowRight />
        </Link>
      ) : null}
    </article>
  )
}

export function ResultPage() {
  const { attemptId = '' } = useParams()
  const navigate = useNavigate()
  const { show } = useToast()
  const { data, loading, error, reload } = useAsync(
    () => api.attempts.result(attemptId).then((result) => result.result),
    [attemptId],
  )
  const [restarting, setRestarting] = useState(false)
  const pageRef = useRevealGroup<HTMLDivElement>()
  const totalScore = useCountUp(Math.round(data?.score?.total ?? 0), 1100)

  if (loading) return <LoadingBlock lines={7} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const percent = data.totalCount
    ? Math.round((data.correctCount / data.totalCount) * 100)
    : 0
  const allSubmitted = data.submittedSections >= data.sectionCount
  const reviewQueue = data.sections
    .flatMap((section) => section.questions)
    .filter(
      (question) =>
        question.checked &&
        question.selected &&
        !question.isCorrect &&
        question.uncertain !== question.selected,
    )
    .slice(0, 3)

  const restart = async () => {
    setRestarting(true)
    try {
      const result = await api.attempts.start(data.paperId, data.scope)
      navigate(`/practice/${result.attemptId}`)
    } catch (err) {
      show(err instanceof Error ? err.message : '重新开始失败', 'error')
    } finally {
      setRestarting(false)
    }
  }

  return (
    <div className="page result-page" ref={pageRef}>
      <Link className="back-link" to={`/papers?scope=${data.scope}`}>
        <IconChevronLeft /> 真题
      </Link>
      <PageHeader
        eyebrow="RESULT"
        title={
          allSubmitted
            ? data.scope === 'writing'
              ? '这篇写完了。'
              : data.scope === 'translation'
                ? '这段翻译完了。'
                : '这套完成了。'
            : '还没完成，先看已提交的部分。'
        }
        description={`${data.paperTitle} · ${formatDate(data.startedAt)}${data.finishedAt ? ` 完成于 ${formatDate(data.finishedAt)}` : ''}`}
        actions={
          <div className="button-row">
            {!allSubmitted ? (
              <Link className="btn btn-primary" to={`/practice/${data.attemptId}`}>
                继续作答 <IconArrowRight />
              </Link>
            ) : (
              <button className="btn btn-primary" onClick={restart} disabled={restarting}>
                {restarting ? '准备中…' : '重做本套'} <IconArrowRight />
              </button>
            )}
            <Link className="btn btn-ghost" to={`/papers?scope=${data.scope}`}>
              <IconPaper /> 回真题
            </Link>
          </div>
        }
      />

      {data.score?.hasData ? (
        <section className="card score-card reveal" data-reveal>
          <CardHead
            eyebrow="SCORE ESTIMATE"
            aside={
              data.scope === 'full' ? (
                <Tag tone={data.score.passed ? 'warm' : undefined}>
                  {data.score.passed ? '已过线' : `差 ${Math.round(Math.abs(data.score.margin))} 分`}
                </Tag>
              ) : (
                <Tag>部分作答</Tag>
              )
            }
          />
          <div className="score-card-body">
            <div className="score-total">
              <strong>{totalScore}</strong>
              <span>/ {Math.round(data.score.max)}</span>
              <small>按本项正确率折算，写译取自评档位，误差约 ±20 分</small>
            </div>
            <ul className="score-parts">
              {(
                [
                  ['听力', data.score.listening, 248.5],
                  ['阅读', data.score.reading, 248.5],
                  ['写译', data.score.writing, 213],
                ] as Array<[string, number, number]>
              ).map(([label, value, max]) => (
                <li key={label}>
                  <span className="score-part-label">{label}</span>
                  <span className="score-bar">
                    <i style={{ width: `${Math.min(100, Math.round((value / max) * 100))}%` }} />
                  </span>
                  <span className="score-part-value">
                    {formatScore(value)}
                    <em> / {formatScore(max)}</em>
                  </span>
                </li>
              ))}
            </ul>
            <p className="micro-note">
              {data.scope === 'full'
                ? '及格线 425 分。'
                : '本次只做了部分题型，没作答的部分按 0 计入，做完整套再看总分更准。'}
              {data.score.writingFallback ? '写译还没有自评，按「基本写满」估算。' : '写译已按你的自评折算。'}
            </p>
          </div>
        </section>
      ) : null}

      {data.totalCount > 0 ? (
        <section className="result-hero reveal" data-reveal>
          <div className="score-ring" style={{ '--score': `${percent}%` } as React.CSSProperties}>
            <div>
              <strong>{percent}</strong>
              <span>%</span>
            </div>
            <small>客观题正确率</small>
          </div>
          <div className="result-hero-copy">
            <span className="eyebrow">CONFIDENCE MAP</span>
            <h2>{data.correctCount} / {data.totalCount} 题答对</h2>
            <p className="muted">
              已完成 {data.submittedSections} / {data.sectionCount} 节。正确率只统计客观题。
              {data.sections.some((section) => section.type === 'writing' || section.type === 'translation')
                ? '写作/翻译已保存，不计入这个百分比。'
                : ''}
            </p>
            <div className="result-badges">
              <Tag tone="warm">稳对 {data.quadrants.confidentCorrect}</Tag>
              <Tag tone="warm">蒙对 {data.quadrants.uncertainCorrect}</Tag>
              <Tag>稳错 {data.quadrants.confidentWrong}</Tag>
              <Tag>蒙错 {data.quadrants.uncertainWrong}</Tag>
              <Tag>未答 {data.quadrants.unanswered}</Tag>
            </div>
          </div>
          <div className="result-quadrants">
            <QuadrantGrid quadrants={data.quadrants} compact />
          </div>
        </section>
      ) : (
        <section className="result-hero result-hero-subjective">
          <div className="subjective-result-mark"><IconCheck /></div>
          <div className="result-hero-copy">
            <span className="eyebrow">SUBJECTIVE TASK</span>
            <h2>{data.submittedSections} / {data.sectionCount} 节已保存</h2>
            <p className="muted">
              写作和翻译没有自动分数。内容已保存在这次作答里，可以回看原文和参考译文（如果资料中有）。
            </p>
          </div>
        </section>
      )}

      {reviewQueue.length ? (
        <section className="card priority-card">
          <CardHead eyebrow="FIRST TO REVIEW" aside={<span className="muted small">确定却答错，最值得回看</span>} />
          <div className="priority-list">
            {reviewQueue.map((question) => {
              const section = data.sections.find((item) =>
                item.questions.some((candidate) => candidate.id === question.id),
              )
              return (
                <Link
                  key={question.id}
                  className="priority-row"
                  to={`/practice/${data.attemptId}?section=${encodeURIComponent(section?.id || '')}&question=${question.id}`}
                >
                  <span className="priority-number">{question.no}</span>
                  <span>{question.stem}</span>
                  <span className="priority-answer">你选 {question.selected}，正确 {question.correctAnswer}</span>
                  <IconArrowRight />
                </Link>
              )
            })}
          </div>
        </section>
      ) : null}

      <section className="result-sections">
        {data.sections.map((section) => (
          <ResultSectionCard key={section.id} section={section} attemptId={data.attemptId} />
        ))}
      </section>

      <section className="card confidence-card result-note">
        <CardHead eyebrow="HOW TO READ THIS" />
        <p>
          {data.scope === 'writing' || data.scope === 'translation'
            ? '主观题没有自动分数，写完只是第一步。回看作答，检查开头句、连接词和关键表达，再写一遍会更稳。'
            : '蒙对不是掌握。下一轮先回「稳错」的题，看定位句和选项之间的替换关系；再把关键生词加入生词本，用键盘拼一遍。本节的批注仍然在作答页里。'}
        </p>
        <div className="button-row">
          <Link className="btn btn-primary" to={`/practice/${data.attemptId}`}>
            {data.scope === 'writing' ? '回看作文' : data.scope === 'translation' ? '回看翻译' : '回到文章看批注'} <IconArrowRight />
          </Link>
          <Link className="btn btn-ghost" to="/notebook">
            打开生词本
          </Link>
        </div>
      </section>
    </div>
  )
}
