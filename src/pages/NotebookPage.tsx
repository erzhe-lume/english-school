import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { phoneticLabel } from '../lib/wordText'
import { useAsync } from '../lib/useAsync'
import { dueLabel, masteryBucket, masteryLabel } from '../lib/format'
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
  const { data, loading, error, reload } = useAsync(() => api.notebook.list(), [])
  const [query, setQuery] = useState('')
  const [pendingRemove, setPendingRemove] = useState<NotebookItem | null>(null)
  const [removing, setRemoving] = useState(false)
  const { show } = useToast()

  const items = useMemo(() => data?.items ?? [], [data?.items])
  const pageRef = useRevealGroup<HTMLDivElement>()
  const totalCount = useCountUp(items.length)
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
          <div className="notebook-toolbar reveal" data-reveal>
            <div className="notebook-summary">
              <IconNotebook />
              <span><strong>{totalCount}</strong> 个生词</span>
              <Tag tone="warm">
                {items.filter((item) => item.dueAt && new Date(item.dueAt) <= new Date()).length} 个现在到期
              </Tag>
            </div>
            <label className="search-field">
              <span className="sr-only">搜索生词</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜单词、释义或原句"
              />
            </label>
          </div>

          <section className="notebook-grid reveal" data-reveal>
            {filtered.map((item) => (
              <article className="notebook-card" key={item.id}>
                <div className="notebook-card-top">
                  <div>
                    <div className="notebook-word">
                      <h2>{item.headword}</h2>
                      {item.pos ? <span className="word-pos">{item.pos}</span> : null}
                      {item.phonetic ? <span className="word-phonetic">{phoneticLabel(item.phonetic)}</span> : null}
                    </div>
                    <p className="notebook-meaning">{item.meaningCn}</p>
                  </div>
                  <div className="notebook-card-tools">
                    <WordSpeaker word={item.headword} size="small" />
                    <button
                      className="icon-button danger"
                      onClick={() => setPendingRemove(item)}
                      aria-label={`从生词本移除 ${item.headword}`}
                      title="移除"
                    >
                      <IconTrash />
                    </button>
                  </div>
                </div>

                <blockquote className="notebook-context">
                  {item.contextEn || item.exampleEn}
                </blockquote>

                <div className="notebook-meta">
                  <span className={`mastery-badge box-${masteryBucket(item.box)}`}>{masteryLabel(item.box)}</span>
                  <span className="muted small">{dueLabel(item.dueAt)}复习</span>
                  {item.sourcePaperTitle ? (
                    <span className="notebook-source">
                      {item.sourcePaperTitle}
                      {item.sourceQuestionNo ? ` · 第 ${item.sourceQuestionNo} 题` : ''}
                    </span>
                  ) : (
                    <span className="notebook-source">手动加入</span>
                  )}
                </div>
              </article>
            ))}
          </section>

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
