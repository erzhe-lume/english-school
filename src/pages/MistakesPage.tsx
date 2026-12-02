import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAuthGate } from '../lib/authGate'
import { useDebounced } from '../lib/useDebounced'
import { useAsync } from '../lib/useAsync'
import { useRevealGroup } from '../lib/motion'
import { formatDate } from '../lib/format'
import { EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconChevronLeft } from '../components/Icons'
import { MistakeUnits } from '../components/mistakes/MistakeUnits'
import type { MistakeCollection, MistakeCollectionFilter } from '../../shared/types'

const TYPE_LABELS: Record<string, string> = {
  reading: '仔细阅读',
  cloze: '选词填空',
  matching: '长篇阅读',
  listening: '听力',
  writing: '写作',
  translation: '翻译',
}

export function MistakesPage() {
  const [paperFilter, setPaperFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'todo' | 'mastered' | 'favorited'>(
    'all',
  )
  const [view, setView] = useState<'list' | 'book'>('book')
  // 册子里再搜一层：只搜题干，且不改册子的筛选条件（清空输入就回到整本）。
  const gate = useAuthGate()
  const [search, setSearch] = useState('')
  const query = useDebounced(search, 240)
  const pageRef = useRevealGroup<HTMLDivElement>()
  const { data, loading, error, reload } = useAsync(
    () =>
      api.mistakes.list({
        status: statusFilter,
        q: query.trim() ? query.trim() : undefined,
      }),
    [statusFilter, query],
  )
  // 复习册按小节聚合；切到清单视图时不发这个请求
  const units = useAsync(
    () =>
      view === 'book'
        ? api.mistakes.units({
            status: statusFilter,
            type: typeFilter === 'all' ? undefined : typeFilter,
            paper: paperFilter === 'all' ? undefined : paperFilter,
            q: query.trim() ? query.trim() : undefined,
          })
        : Promise.resolve({ units: [], total: 0 }),
    [view, statusFilter, typeFilter, paperFilter, query],
  )

  const stats = useAsync(() => api.mistakes.stats(), [])

  const collections = useAsync(() => api.mistakes.collections(), [])
  const [activeCollection, setActiveCollection] = useState('')
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveTitle, setSaveTitle] = useState('')
  const [savingCollection, setSavingCollection] = useState(false)

  const currentFilter: MistakeCollectionFilter = {
    type: typeFilter === 'all' ? undefined : typeFilter,
    status: statusFilter,
    paper: paperFilter === 'all' ? undefined : paperFilter,
  }

  const activeItem = collections.data?.items.find((item) => item.id === activeCollection)
  const filterDirty =
    Boolean(activeItem) &&
    (activeItem?.filter.type !== currentFilter.type ||
      activeItem?.filter.status !== currentFilter.status ||
      activeItem?.filter.paper !== currentFilter.paper)

  async function togglePin() {
    if (!activeItem) return
    await api.mistakes.pinCollection(activeItem.id, !activeItem.pinned)
    await collections.reload()
  }

  function defaultCollectionTitle() {
    const parts: string[] = []
    parts.push(typeFilter === 'all' ? '全部题型' : (TYPE_LABELS[typeFilter] ?? typeFilter))
    if (statusFilter === 'todo') parts.push('待订正')
    else if (statusFilter === 'mastered') parts.push('已掌握')
    else if (statusFilter === 'favorited') parts.push('收藏')
    if (paperFilter !== 'all') parts.push('单套')
    return parts.join(' · ')
  }

  function applyCollection(item: MistakeCollection) {
    setActiveCollection(item.id)
    setTypeFilter(item.filter.type ?? 'all')
    setStatusFilter(item.filter.status ?? 'all')
    setPaperFilter(item.filter.paper ?? 'all')
    setSaveTitle(item.title)
  }

  function clearCollection() {
    setActiveCollection('')
    setTypeFilter('all')
    setStatusFilter('all')
    setPaperFilter('all')
  }

  async function saveCollection() {
    const title = saveTitle.trim()
    if (!title || savingCollection) return
    setSavingCollection(true)
    try {
      const active = collections.data?.items.find((item) => item.id === activeCollection)
      const result = active
        ? await api.mistakes.updateCollection(active.id, title, currentFilter)
        : await api.mistakes.createCollection(title, currentFilter)
      setActiveCollection(result.item.id)
      setSaveOpen(false)
      collections.reload()
    } finally {
      setSavingCollection(false)
    }
  }

  async function removeCollection(id: string) {
    await api.mistakes.deleteCollection(id)
    if (activeCollection === id) clearCollection()
    collections.reload()
  }

  const papers = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of data?.items || []) map.set(item.paperId, item.paperTitle)
    return [...map.entries()]
  }, [data])

  const items = useMemo(
    () =>
      (data?.items || []).filter(
        (item) =>
          (paperFilter === 'all' || item.paperId === paperFilter) &&
          (typeFilter === 'all' || item.sectionType === typeFilter),
      ),
    [data, paperFilter, typeFilter],
  )
  const todoCount = (data?.items || []).filter((item) => !item.mastered).length

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  return (
    <div className="page mistakes-page" ref={pageRef}>
      <Link className="back-link" to="/">
        <IconChevronLeft /> 今日
      </Link>
      <PageHeader
        eyebrow="MISTAKES"
        title="错题，回头看一眼。"
        description="只收已经提交且选了但答错的题；同一道题保留最近一次，回到原题可以看定位和解析。"
        actions={
          <div className="mistake-head-actions">
            <Tag tone="warm">共 {data.items.length} 题 · 待订正 {todoCount}</Tag>
            <Link className="btn btn-primary small" to="/mistakes/drill">
              错题重做 <IconArrowRight />
            </Link>
          </div>
        }
      />

      {data.items.length === 0 &&
      (collections.data?.items.length ?? 0) === 0 &&
      statusFilter === 'all' &&
      typeFilter === 'all' &&
      paperFilter === 'all' ? (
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
          {stats.data ? (
            <section className="card mistake-stats reveal" data-reveal>
              <div className="mistake-rate">
                <p className="eyebrow">MASTERY</p>
                <strong>
                  {Math.round(stats.data.stats.masteredRate * 100)}
                  <span>%</span>
                </strong>
                <p className="muted small">
                  已掌握 {stats.data.stats.mastered} / {stats.data.stats.total} 题 · 待订正{' '}
                  {stats.data.stats.todo}
                </p>
              </div>
              <div className="mistake-week">
                <p className="eyebrow">本周订正 {stats.data.stats.weekFixed} 题</p>
                <ul>
                  {stats.data.stats.weekSeries.map((point) => {
                    const peak = Math.max(
                      1,
                      ...stats.data!.stats.weekSeries.map((item) => item.count),
                    )
                    return (
                      <li
                        key={point.date}
                        className={point.count > 0 ? 'has' : ''}
                        title={`${point.date} · ${point.count} 题`}
                      >
                        <i style={{ height: `${Math.round((point.count / peak) * 100)}%` }} />
                        <span>{point.label}</span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </section>
          ) : null}

          <div className="mistake-view-switch" role="tablist" aria-label="错题视图">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'book'}
              className={`filter-chip${view === 'book' ? ' active' : ''}`}
              onClick={() => setView('book')}
            >
              复习册
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'list'}
              className={`filter-chip${view === 'list' ? ' active' : ''}`}
              onClick={() => setView('list')}
            >
              清单
            </button>
            <span className="muted small">
              {view === 'book'
                ? `${units.data?.total ?? 0} 个可复习单元`
                : `显示 ${items.length} 题`}
            </span>
          </div>

          <div className="collection-bar">
            <div className="collection-chips">
              <button
                type="button"
                className={`filter-chip${activeCollection === '' ? ' active' : ''}`}
                onClick={clearCollection}
              >
                全部错题
              </button>
              {(collections.data?.items ?? []).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`filter-chip${activeCollection === item.id ? ' active' : ''}`}
                  onClick={() => applyCollection(item)}
                  title={[
                    item.filter.type ? `题型 ${TYPE_LABELS[item.filter.type] ?? item.filter.type}` : '',
                    item.filter.status !== 'all' ? `状态 ${item.filter.status}` : '',
                    item.filter.paper ? `试卷 ${item.filter.paper}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  {item.pinned ? (
                    <span className="collection-pin" aria-label="已置顶">
                      ★
                    </span>
                  ) : null}
                  {item.title}
                  <span className="collection-count">{item.count}</span>
                </button>
              ))}
              <button
                type="button"
                className="filter-chip collection-new"
                onClick={() =>
                  gate(() => {
                    setSaveTitle(defaultCollectionTitle())
                    setSaveOpen(true)
                  })
                }
              >
                + 存为册子
              </button>
            </div>
            {activeCollection ? (
              <div className="collection-actions">
                <button type="button" className="text-link" onClick={togglePin}>
                  {activeItem?.pinned ? '取消置顶' : '置顶这本'}
                </button>
                <button
                  type="button"
                  className="text-link"
                  onClick={() =>
                    gate(() => {
                      setSaveTitle(
                        collections.data?.items.find((item) => item.id === activeCollection)?.title ??
                          defaultCollectionTitle(),
                      )
                      setSaveOpen(true)
                    })
                  }
                >
                  用当前筛选更新这本
                </button>
                <button
                  type="button"
                  className="text-link danger"
                  onClick={() => removeCollection(activeCollection)}
                >
                  删除
                </button>
              </div>
            ) : (
              <span className={`collection-hint${filterDirty ? ' is-dirty' : ''}`}>
                {filterDirty ? '筛选已改动，点左边「用当前筛选更新这本」保存' : '册子只存筛选条件，新错题会自动进来'}
              </span>
            )}
          </div>

          <Modal
            open={saveOpen}
            title={activeCollection ? '更新这本册子' : '存成一本册子'}
            onClose={() => setSaveOpen(false)}
            footer={
              <>
                <button className="btn btn-ghost" type="button" onClick={() => setSaveOpen(false)}>
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!saveTitle.trim() || savingCollection}
                  onClick={saveCollection}
                >
                  {savingCollection ? '保存中…' : '保存'}
                </button>
              </>
            }
          >
            <label className="collection-field">
              <span>册子名字</span>
              <input
                value={saveTitle}
                maxLength={40}
                autoFocus
                placeholder="比如：六级听力 · 待订正"
                onChange={(event) => setSaveTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void saveCollection()
                }}
              />
            </label>
            <p className="muted small">
              存的是此刻的筛选条件（题型 / 状态 / 试卷），而不是这几道题。以后新做错的同类题会自动出现在这本里。
            </p>
          </Modal>

          <div className="mistake-toolbar reveal" data-reveal>
            <label className="mistake-search">
              <span>搜题干</span>
              <input
                type="search"
                value={search}
                placeholder="比如 reasoning / 段落"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <label>
              <span>按题型</span>
              <select
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
              >
                <option value="all">全部题型</option>
                {Object.entries(TYPE_LABELS).map(([id, label]) => (
                  <option value={id} key={id}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>按状态</span>
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as 'all' | 'todo' | 'mastered' | 'favorited')
                }
              >
                <option value="all">全部</option>
                <option value="todo">待订正</option>
                <option value="mastered">已掌握</option>
                <option value="favorited">收藏</option>
              </select>
            </label>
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
          </div>

          {view === 'book' ? (
            units.loading ? (
              <LoadingBlock lines={4} />
            ) : units.error ? (
              <ErrorState message={units.error} onRetry={units.reload} />
            ) : (units.data?.units.length ?? 0) === 0 ? (
              <EmptyState
                eyebrow="NO UNITS"
                title="这一档没有待复习的错题单元。"
                description="换个状态或题型看看，或者去做一套新的真题。"
              />
            ) : (
              <MistakeUnits units={units.data?.units ?? []} onRefresh={units.reload} />
            )
          ) : (
          <section className="card mistake-list-card reveal" data-reveal>
            {items.length === 0 ? (
              <p className="micro-note">这一档没有错题了，换个筛选或者回「复习册」看看。</p>
            ) : null}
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
                    {item.mastered ? <span className="mistake-mastered">已掌握</span> : null}
                    {item.retryCount ? <span>订正 {item.retryCount} 次</span> : null}
                    <span>{formatDate(item.checkedAt)}</span>
                  </span>
                </span>
                <IconArrowRight className="mistake-arrow" />
              </Link>
            ))}
          </section>
          )}
        </>
      )}
    </div>
  )
}
