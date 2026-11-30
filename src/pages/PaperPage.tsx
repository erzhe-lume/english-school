import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useToast } from '../toast'
import type { Scope } from '../../shared/types'
import { CardHead, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconChevronLeft, IconClock, IconPaper } from '../components/Icons'

const SCOPE_LABELS: Record<Scope, string> = {
  reading: '阅读',
  listening: '听力',
  writing: '写作',
  translation: '翻译',
  full: '整卷',
}

export function PaperPage() {
  const { paperId = '' } = useParams()
  const [params] = useSearchParams()
  const rawScope = params.get('scope') || 'reading'
  const scope: Scope = ['reading', 'listening', 'writing', 'translation', 'full'].includes(rawScope)
    ? (rawScope as Scope)
    : 'reading'
  const navigate = useNavigate()
  const { show } = useToast()
  const [starting, setStarting] = useState(false)
  const { data, loading, error, reload } = useAsync(
    () => api.papers.get(paperId, scope).then((result) => result.paper),
    [paperId, scope],
  )

  if (loading) return <LoadingBlock lines={5} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const last = data.lastAttempt
  const inProgress = last?.status === 'in_progress'
  const subjective = scope === 'writing' || scope === 'translation'

  const start = async (resume: boolean) => {
    if (resume && last) {
      navigate(`/practice/${last.id}`)
      return
    }
    setStarting(true)
    try {
      const result = await api.attempts.start(data.id, scope)
      navigate(`/practice/${result.attemptId}`)
    } catch (err) {
      show(err instanceof Error ? err.message : '开始作答失败', 'error')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="page paper-page">
      <Link className="back-link" to={`/papers?scope=${scope}`}>
        <IconChevronLeft /> 返回{SCOPE_LABELS[scope]}
      </Link>

      <PageHeader
        eyebrow={`PAPER · ${SCOPE_LABELS[scope]}`}
        title={data.title}
        description={
          data.sourceNote && data.sourceNote !== data.title ? data.sourceNote : undefined
        }
        actions={<Tag tone="warm">{SCOPE_LABELS[scope]} · {data.durationMin} 分钟</Tag>}
      />

      <section className="paper-overview">
        <article className="card paper-info-card">
          <div className="info-row">
            <span>建议用时</span>
            <strong><IconClock /> {data.durationMin} 分钟</strong>
          </div>
          <div className="info-row">
            <span>小节</span>
            <strong>{data.sectionCount} 节</strong>
          </div>
          <div className="info-row">
            <span>题目</span>
            <strong>{subjective ? '主观题 1 道' : `${data.questionCount} 道`}</strong>
          </div>
          <div className="info-row">
            <span>分类</span>
            <strong>{SCOPE_LABELS[scope]}</strong>
          </div>
          {last ? (
            <div className="info-row">
              <span>上次进度</span>
              <strong>
                {last.status === 'in_progress'
                  ? `${last.submittedSections} / ${data.sectionCount} 节`
                  : subjective
                    ? '已提交'
                    : `${last.correctCount} / ${last.totalCount} 题`}
              </strong>
            </div>
          ) : null}
        </article>

        <article className="card start-card">
          <span className="eyebrow">BEFORE YOU START</span>
          <h2>{inProgress ? '接着上次继续' : subjective ? '给自己 30 分钟' : '一次只读一节'}</h2>
          <p className="muted">
            {inProgress
              ? '已保存的作答、草稿和批注都在，计时会从上一次开始的时间继续。'
              : scope === 'listening'
                ? '开始后先播放原始录音；每道题的选项都在页面里，题目本身在音频中。'
                : scope === 'writing'
                  ? '按题目写一篇 150–200 词的短文。离开页面也会自动保存草稿。'
                  : scope === 'translation'
                    ? '把中文段落译成英文。有参考译文的套卷，会在提交后给出对照。'
                    : scope === 'full'
                      ? '按整套试卷顺序作答，总计时 130 分钟。客观题自动批改，写作和翻译保存后自评。'
                      : '逐节作答，提交后锁定。每个模块都能手写批注；阅读文章可以点词查义并加入生词本。'}
          </p>
          <div className="button-row">
            {inProgress ? (
              <button className="btn btn-primary" onClick={() => start(true)}>
                继续作答 <IconArrowRight />
              </button>
            ) : (
              <button className="btn btn-primary" onClick={() => start(false)} disabled={starting}>
                {starting ? '正在开始…' : `开始${SCOPE_LABELS[scope]}`} <IconArrowRight />
              </button>
            )}
          </div>
          <p className="micro-note">
            计时、自动保存、夜间模式都在作答页；中途离开不会丢草稿。
          </p>
        </article>
      </section>

      <section className="card section-outline">
        <CardHead eyebrow="SECTIONS" aside={<IconPaper className="card-icon" />} />
        {data.sections.map((section) => (
          <div className="outline-row" key={section.id}>
            <span className="outline-index">{String(section.orderNo).padStart(2, '0')}</span>
            <div>
              <h3>{section.title}</h3>
              <p className="muted">
                {section.type === 'listening'
                  ? '原始音频 + 题目选项'
                  : section.type === 'writing'
                    ? '写作题 · 可保存草稿'
                    : section.type === 'translation'
                      ? '汉译英 · 可保存草稿'
                      : section.instructions}
              </p>
            </div>
            <span className="outline-count">
              {section.questionCount ? `${section.questionCount} 题` : '主观题'}
            </span>
          </div>
        ))}
      </section>
    </div>
  )
}
