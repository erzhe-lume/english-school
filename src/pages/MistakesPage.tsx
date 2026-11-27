import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { formatDate } from '../lib/format'
import { EmptyState, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconChevronLeft } from '../components/Icons'

const TYPE_LABELS: Record<string, string> = {
  reading: '仔细阅读',
  cloze: '选词填空',
  matching: '长篇阅读',
  listening: '听力',
  writing: '写作',
  translation: '翻译',
}

export function MistakesPage() {
  const { data, loading, error, reload } = useAsync(
    () => api.mistakes.list(),
    [],
  )
  const [paperFilter, setPaperFilter] = useState('all')

  const papers = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of data?.items || []) map.set(item.paperId, item.paperTitle)
    return [...map.entries()]
  }, [data])

  const items = useMemo(
    () => (data?.items || []).filter((item) => paperFilter === 'all' || item.paperId === paperFilter),
    [data, paperFilter],
  )

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  return (
    <div className="page mistakes-page">
      <Link className="back-link" to="/stats">
        <IconChevronLeft /> 统计
      </Link>
      <PageHeader
        eyebrow="MISTAKES"
        title="错题，回头看一眼。"
        description="只收已经提交且选了但答错的题；同一道题保留最近一次，回到原题可以看定位和解析。"
        actions={<Tag tone="warm">共 {data.items.length} 题</Tag>}
      />

      {data.items.length === 0 ? (
        <EmptyState
          eyebrow="NO MISTAKES YET"
          title="还没有错题。"
          description="做完并提交一套真题后，答错的客观题会自动汇总到这里。"
          action={
            <Link className="btn btn-primary" to="/papers">
              去选一套真题 <IconArrowRight />
            </Link>
          }
        />
      ) : (
        <>
          <div className="mistake-toolbar">
            <label>
              <span>按试卷筛选</span>
              <select
                value={paperFilter}
                onChange={(event) => setPaperFilter(event.target.value)}
              >
                <option value="all">全部试卷</option>
                {papers.map(([id, title]) => (
                  <option value={id} key={id}>{title}</option>
                ))}
              </select>
            </label>
            <span className="muted small">显示 {items.length} 题</span>
          </div>

          <section className="card mistake-list-card">
            {items.map((item) => (
              <Link
                className="mistake-row"
                key={`${item.paperId}-${item.questionId}`}
                to={`/practice/${item.attemptId}?section=${encodeURIComponent(item.sectionId)}&question=${item.questionId}`}
              >
                <span className="mistake-mark">×</span>
                <span className="mistake-main">
                  <span className="mistake-source">
                    {item.paperTitle} · {item.sectionTitle || TYPE_LABELS[item.sectionType] || item.sectionType}
                  </span>
                  <span className="mistake-stem">
                    <strong>第 {item.no} 题</strong>
                    {item.stem}
                  </span>
                  <span className="mistake-meta">
                    <span>你选 {item.selected}</span>
                    <span>答案 {item.correctAnswer}</span>
                    {item.uncertain ? <span className="mistake-uncertain">不确定</span> : null}
                    <span>{formatDate(item.checkedAt)}</span>
                  </span>
                </span>
                <IconArrowRight className="mistake-arrow" />
              </Link>
            ))}
          </section>
        </>
      )}
    </div>
  )
}
