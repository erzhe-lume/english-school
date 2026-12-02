import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { phoneticLabel } from '../lib/wordText'
import { useAsync } from '../lib/useAsync'
import { dueLabel } from '../lib/format'
import { useToast } from '../toast'
import { useCountUp, useRevealGroup } from '../lib/motion'
import type { NotebookItem } from '../../shared/types'
import { EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, Tag } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import {
  IconArrowRight,
  IconKeyboard,
  IconNotebook,
  IconTrash,
} from '../components/Icons'

export function NotebookPage() {
  const [level, setLevel] = useState<'all' | 'cet4' | 'cet6'>('all')
  const { data, loading, error, reload } = useAsync(() => api.notebook.list(level), [level])
  const [query, setQuery] = useState('')
  const [pendingRemove, setPendingRemove] = useState<NotebookItem | null>(null)
  const [removing, setRemoving] = useState(false)
  const { show } = useToast()

  const items = useMemo(() => data?.items ?? [], [data?.items])
  const pageRef = useRevealGroup<HTMLDivElement>()
  const totalCount = useCountUp(items.length)
  const dueCount = items.filter((item) => item.dueAt && new Date(item.dueAt) <= new Date()).length
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.headword.toLowerCase().includes(q) ||
        item.meaningCn.includes(q) ||
        item.contextEn.toLowerCase().includes(q),
    )
  }, [items, query])

  const remove = async () => {
    if (!pendingRemove) return
    setRemoving(true)
    try {
      await api.notebook.remove(pendingRemove.id)
      show(`已从生词本移除 ${pendingRemove.headword}`, 'info')
      setPendingRemove(null)
      reload()
    } catch (err) {
      show(err instanceof Error ? err.message : '移除失败', 'error')
    } finally {
      setRemoving(false)
    }
  }

  if (loading) return <LoadingBlock lines={6} />
  if (error) return <ErrorState message={error} onRetry={reload} />

  return (
    <div className="page notebook-page" ref={pageRef}>
      <PageHeader
        eyebrow="NOTEBOOK"
        title="带着原句回来的词。"
        description="从真题解析里加入的生词，会保留它出现的那句话和出处。"
        actions={
          items.length ? (
            <Link className="btn btn-primary" to="/words/session?deck=notebook&mode=spell">
              <IconKeyboard /> 复习生词
            </Link>
          ) : null
        }
      />

      {items.length === 0 ? (
        <EmptyState
          eyebrow="NO WORDS YET"
          title="生词本还是空的。"
          description="做完一节阅读，在解析下方点几个关键生词；它们会出现在这里，也会进入拼写队列。"
          action={
            <Link className="btn btn-primary" to="/papers">
              去刷真题 <IconArrowRight />
            </Link>
          }
        />
      ) : (
        <>
          {/* 左侧是筛选与搜索，右侧是词表 —— 一屏里能扫过去的行，比一堆卡片省掉一半滚动。 */}
          <div className="notebook-layout">
            <aside className="notebook-aside reveal" data-reveal>
              <div className="notebook-summary">
                <IconNotebook />
                <span><strong>{totalCount}</strong> 个生词</span>
                {dueCount ? <Tag tone="warm">{dueCount} 个现在到期</Tag> : null}
              </div>
              <div className="notebook-filters" role="group" aria-label="按级别筛选">
                {([
                  ['all', '全部'],
                  ['cet4', '四级'],
                  ['cet6', '六级'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`filter-chip${level === value ? ' active' : ''}`}
                    aria-pressed={level === value}
                    onClick={() => setLevel(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="search-field notebook-search">
                <span className="sr-only">搜索生词</span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜单词、释义或原句"
                />
              </label>
              <p className="notebook-aside-hint">点词条上的喇叭可以听发音；「复习生词」会把整本送进拼写队列。</p>
            </aside>

            <section className="notebook-list reveal" data-reveal>
              {filtered.map((item, index) => {
                const context = item.contextEn || item.exampleEn || ''
                return (
                  <article className="notebook-row" key={item.id}>
                    <span className="notebook-row-index" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <div className="notebook-row-main">
                      <div className="notebook-row-head">
                        <h2>{item.headword}</h2>
                        {item.pos ? <span className="word-pos">{item.pos}</span> : null}
                        {item.phonetic ? <span className="word-phonetic">{phoneticLabel(item.phonetic)}</span> : null}
                        <WordSpeaker word={item.headword} size="small" />
                      </div>
                      <p className="notebook-row-meaning">{item.meaningCn}</p>
                    </div>
                    <p className="notebook-row-context" title={context}>
                      {context || <span className="notebook-row-context-none">没有原句</span>}
                    </p>
                    <div className="notebook-row-side">
                      <span className={`notebook-due${dueLabel(item.dueAt) === '现在' ? ' is-now' : ''}`}>
                        {dueLabel(item.dueAt)}复习
                      </span>
                      {item.sourcePaperTitle ? (
                        <span className="notebook-source">
                          {item.sourcePaperTitle}
                          {item.sourceQuestionNo ? ` · 第 ${item.sourceQuestionNo} 题` : ''}
                        </span>
                      ) : null}
                      <button
                        className="icon-button danger notebook-row-remove"
                        onClick={() => setPendingRemove(item)}
                        aria-label={`从生词本移除 ${item.headword}`}
                        title="移除"
                      >
                        <IconTrash />
                      </button>
                    </div>
                  </article>
                )
              })}
            </section>
          </div>

          {filtered.length === 0 ? (
            <p className="muted empty-inline">没有匹配的生词。</p>
          ) : null}
        </>
      )}

      <Modal
        open={Boolean(pendingRemove)}
        title="从生词本移除？"
        onClose={() => (removing ? null : setPendingRemove(null))}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setPendingRemove(null)} disabled={removing}>
              取消
            </button>
            <button className="btn btn-danger" onClick={remove} disabled={removing}>
              {removing ? '移除中…' : '移除'}
            </button>
          </>
        }
      >
        <p>
          <strong>{pendingRemove?.headword}</strong> 会从生词本和「真题生词」队列里消失。
          它的复习记录会保留在核心词里，不会删除。
        </p>
      </Modal>
    </div>
  )
}

