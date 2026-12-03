import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { CardHead, EmptyState, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconCheck, IconChevronLeft } from '../components/Icons'
import { useToast } from '../toast'
import type { DrillItem, DrillVerdict } from '../../shared/types'

const TYPES = [
  { id: 'all', label: '全部题型' },
  { id: 'listening', label: '听力' },
  { id: 'cloze', label: '选词填空' },
  { id: 'matching', label: '长篇阅读' },
  { id: 'reading', label: '仔细阅读' },
]

const TYPE_LABELS: Record<string, string> = Object.fromEntries(TYPES.map((item) => [item.id, item.label]))

export function DrillPage() {
  const { show } = useToast()
  const [params, setParams] = useSearchParams()
  const sectionId = params.get('section') || ''
  const [type, setType] = useState('all')
  const [round, setRound] = useState(0)
  const { data, loading, error, reload } = useAsync(
    () => api.mistakes.drill({ type, sectionId: sectionId || undefined, limit: sectionId ? 30 : 10 }),
    [type, round, sectionId],
  )

  const [index, setIndex] = useState(0)
  const [touched, setTouched] = useState<Record<number, string>>({})
  const [verdicts, setVerdicts] = useState<Record<number, DrillVerdict>>({})
  function changeType(next: string) {
    setType(next)
    resetProgress()
  }

  function again() {
    setRound((r) => r + 1)
    resetProgress()
  }

  const [busy, setBusy] = useState(false)
  const [mastered, setMastered] = useState<Record<number, boolean>>({})

  const items = useMemo(() => data?.items || [], [data])
  const current: DrillItem | null = items[index] || null
  const verdict = current ? verdicts[current.questionId] : undefined

  // 以前靠 `useEffect([data])` 重置：依赖的是对象引用，同引用就不清。
  // 现在在「换题型 / 再来一组」这两个真正的入口里重置，行为可预期。
  function resetProgress() {
    setIndex(0)
    setTouched({})
    setVerdicts({})
    setMastered({})
  }

  const choose = async (optionId: string) => {
    if (!current || busy || verdict) return
    setBusy(true)
    setTouched((prev) => ({ ...prev, [current.questionId]: optionId }))
    try {
      const result = await api.mistakes.check(current.questionId, optionId)
      setVerdicts((prev) => ({ ...prev, [current.questionId]: result.verdict }))
      if (result.verdict.correct) show('这道订正好了', 'success')
    } catch (err) {
      show(err instanceof Error ? err.message : '判定失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const mark = async (value: boolean) => {
    if (!current || busy) return
    setBusy(true)
    try {
      await api.mistakes.mark(current.questionId, value)
      setMastered((prev) => ({ ...prev, [current.questionId]: value }))
      show(value ? '已标为掌握' : '回到待订正', 'success')
    } catch (err) {
      show(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const next = () => {
    if (index + 1 < items.length) {
      setIndex(index + 1)
      return
    }
    again()
  }

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const answered = Object.keys(verdicts).length
  const right = Object.values(verdicts).filter((item) => item.correct).length

  return (
    <div className="page drill-page">
      <Link className="back-link" to="/mistakes">
        <IconChevronLeft /> 错题
      </Link>
      {sectionId ? (
        <div className="drill-scope-note">
          <span>这一组只做这一篇里的错题，做完可以点「再来一组」继续刷同一篇。</span>
          <button
            type="button"
            className="text-link"
            onClick={() => {
              const next = new URLSearchParams(params)
              next.delete('section')
              setParams(next, { replace: true })
            }}
          >
            改成全部错题
          </button>
        </div>
      ) : null}
      <PageHeader
        eyebrow="DRILL"
        title="错题重做，只出没订正过的。"
        description="答对一次就移出错题集；也可以手动标记掌握。选完立刻判定，解析沿用原题。"
        actions={<Tag tone="warm">{right}/{answered} 已订正</Tag>}
      />

      <div className="drill-filters">
        {TYPES.map((item) => (
          <button
            key={item.id}
            className={`filter-chip${type === item.id ? ' active' : ''}`}
            onClick={() => changeType(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyState
          eyebrow="ALL CLEAR"
          title="这一档没有待订正的错题了。"
          description="换一个题型，或者回错题清单里手动把题目标回待订正。"
          action={
            <Link className="btn btn-primary" to="/mistakes">
              回错题清单 <IconArrowRight />
            </Link>
          }
        />
      ) : current ? (
        <section className="card drill-card">
          <CardHead
            eyebrow={`${TYPE_LABELS[current.sectionType] || current.sectionType} · 第 ${current.no} 题`}
            aside={<span className="muted small">{index + 1} / {items.length}</span>}
          />
          {current.passage ? (
            <details className="drill-passage" open={current.passage.length < 700}>
              <summary>{current.passageTitle || '原文'}</summary>
              <p>{current.passage}</p>
            </details>
          ) : null}
          <p className="drill-stem">{current.stem}</p>
          <div className="drill-options">
            {current.options.map((option) => {
              const chosen = touched[current.questionId] === option.id
              const isAnswer = verdict && verdict.answer === option.id
              return (
                <button
                  key={option.id}
                  className={`drill-option${chosen ? ' chosen' : ''}${isAnswer ? ' answer' : ''}${
                    verdict && chosen && !verdict.correct ? ' wrong' : ''
                  }`}
                  onClick={() => choose(option.id)}
                  disabled={busy || Boolean(verdict)}
                >
                  <span className="drill-option-id">{option.id}</span>
                  <span>{option.text}</span>
                </button>
              )
            })}
          </div>

          {verdict ? (
            <div className={`drill-verdict ${verdict.correct ? 'ok' : 'bad'}`}>
              <p className="drill-verdict-line">
                {verdict.correct ? <IconCheck /> : '×'} {verdict.correct ? '答对了' : '还差一点'}
                <span className="muted small">
                  正确答案 {verdict.answer} · 这是第 {verdict.retryCount} 次订正
                </span>
              </p>
              {verdict.explanation?.locate ? (
                <p className="drill-explain">
                  <span className="eyebrow">定位句</span>
                  {verdict.explanation.locate}
                </p>
              ) : null}
              {verdict.explanation?.why ? (
                <p className="drill-explain">
                  <span className="eyebrow">为什么</span>
                  {verdict.explanation.why}
                </p>
              ) : null}
              {verdict.explanation?.zh && verdict.explanation.zh !== verdict.explanation.why ? (
                <p className="drill-explain">
                  <span className="eyebrow">句意</span>
                  {verdict.explanation.zh}
                </p>
              ) : null}
              {verdict.explanation?.mean ? (
                <p className="drill-explain">
                  <span className="eyebrow">词义</span>
                  {verdict.explanation.mean}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="drill-actions">
            <button
              className="btn btn-ghost small"
              onClick={() => mark(!(mastered[current.questionId] ?? false))}
              disabled={busy}
            >
              {mastered[current.questionId] ? '标回待订正' : '标记已掌握'}
            </button>
            <button className="btn btn-primary small" onClick={next} disabled={busy}>
              {index + 1 < items.length ? '下一题' : '再来一组'} <IconArrowRight />
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
