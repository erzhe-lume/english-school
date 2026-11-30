import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api'
import { masteryBucket, masteryLabel } from '../../lib/format'
import { WordSpeaker } from '../WordSpeaker'
import { IconKeyboard } from '../Icons'
import type { WordSessionItem } from '../../../shared/types'

export function WordBookPanel({
  id,
  label,
  bookTitle,
  bookId,
  total,
  due,
  fresh,
  custom,
  active,
  onActivate,
  onDelete,
}: {
  id: string
  label: string
  bookTitle: string
  bookId: string
  total: number
  due: number
  fresh: number
  custom: boolean
  active: boolean
  onActivate?: () => void
  onDelete?: () => void
}) {
  const PAGE = 200
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [words, setWords] = useState<WordSessionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState('')
  // 分页游标单独记：拿 words.length 当 offset，列表被去重过就会重复追加
  const loadedOffset = useRef(0)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 260)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setFailed('')
    const job = custom
      ? api.wordbooks.get(bookId).then((result) => result.words)
      : api.wordbooks.systemPage(bookId, { limit: PAGE, q: debounced }).then((result) => result.words)
    loadedOffset.current = 0
    job
      .then((rows) => {
        if (alive) {
          setWords(rows)
          loadedOffset.current = rows.length
        }
      })
      .catch((cause: unknown) => {
        if (alive) {
          setWords([])
          setFailed(cause instanceof Error ? cause.message : '词表加载失败')
        }
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [bookId, custom, debounced])

  const filtered = useMemo(() => {
    if (!custom) return words
    const q = debounced.toLowerCase()
    if (!q) return words
    return words.filter(
      (word) =>
        word.headword.toLowerCase().includes(q) ||
        word.meaningCn.includes(q) ||
        word.pos.toLowerCase().includes(q),
    )
  }, [words, debounced, custom])

  const visible = filtered
  const canLoadMore = !custom && !debounced && words.length < total

  const loadMore = async () => {
    setLoadingMore(true)
    try {
      const result = await api.wordbooks.systemPage(bookId, {
        limit: PAGE,
        offset: loadedOffset.current,
      })
      // 按 id 去重：服务端排序在数据变更后可能让同一条回到上一页
      setWords((prev) => {
        const seen = new Set(prev.map((word) => word.id))
        return [...prev, ...result.words.filter((word) => !seen.has(word.id))]
      })
      loadedOffset.current += result.words.length
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : '加载失败')
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <div className="word-book-panel" id={id} role="region" aria-label={label}>
      <div className="word-book-panel-actions">
        <span className="word-book-panel-note">
          待复习 {due} · 未学 {fresh}
        </span>
        <div className="word-book-panel-links">
          {active ? (
            <span className="word-book-panel-note">当前词书</span>
          ) : onActivate ? (
            <button type="button" className="btn btn-ghost small" onClick={onActivate}>
              设为当前词书
            </button>
          ) : null}
          <Link className="btn btn-ghost small" to={`/words/books/${encodeURIComponent(bookId)}`}>
            翻完整词表
          </Link>
          <Link
            className="btn btn-primary small"
            to={`/words/session?deck=core&book=${encodeURIComponent(bookId)}&label=${encodeURIComponent(bookTitle)}&mode=spell`}
          >
            <IconKeyboard />
            练这本
          </Link>
          <Link
            className="btn btn-ghost small"
            to={`/words/session?deck=core&book=${encodeURIComponent(bookId)}&label=${encodeURIComponent(bookTitle)}&mode=recall`}
          >
            认词
          </Link>
          {onDelete ? (
            <button type="button" className="text-link small danger-link" onClick={onDelete}>
              删除词书
            </button>
          ) : null}
        </div>
      </div>
      <div className="word-book-toolbar">
        <label className="search-field">
          <span className="sr-only">搜索{label}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索单词或中文释义"
          />
        </label>
        {query ? (
          <span className="word-book-panel-note">
            {filtered.length} / {words.length} 个匹配
          </span>
        ) : null}
      </div>
      <div className="word-list">
        {visible.map((word) => (
          <div className="word-list-row" key={word.id}>
            <div className="word-list-main">
              <div className="word-list-title">
                <strong>{word.headword}</strong>
                {word.pos ? <span className="word-pos">{word.pos}</span> : null}
                {word.phonetic ? <span className="word-phonetic">{word.phonetic}</span> : null}
                <WordSpeaker word={word.headword} size="small" />
              </div>
              <p>{word.meaningCn}</p>
            </div>
            <span className={`mastery-badge box-${masteryBucket(word.box ?? 0)}`}>
              {word.box ? masteryLabel(word.box) : '未学'}
            </span>
          </div>
        ))}
        {loading ? <p className="muted empty-inline">正在加载词表…</p> : null}
        {!loading && visible.length === 0 ? (
          <p className="muted empty-inline">{failed || '没有匹配的词。'}</p>
        ) : null}
      </div>
      {canLoadMore ? (
        <button
          type="button"
          className="text-link list-toggle"
          disabled={loadingMore}
          onClick={loadMore}
        >
          {loadingMore ? '加载中…' : `加载更多（已显示 ${words.length} / ${total}）`}
        </button>
      ) : null}
    </div>
  )
}
