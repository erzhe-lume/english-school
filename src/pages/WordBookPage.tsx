import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useDebounced } from '../lib/useDebounced'
import { masteryBucket, masteryLabel } from '../lib/format'
import { cleanMeaning, phoneticLabel } from '../lib/wordText'
import { EmptyState, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import { IconArrowRight, IconKeyboard, IconSearch } from '../components/Icons'
import type { CustomWordBook, SystemWordBook, WordSessionItem } from '../../shared/types'

const PAGE_SIZE = 50
const LEVEL_LABEL: Record<string, string> = { cet4: '四级', cet6: '六级' }



type BookMeta =
  | { kind: 'system'; book: SystemWordBook }
  | { kind: 'custom'; book: CustomWordBook }

/**
 * 词书详情页：从词书列表点书名进来，翻完整本词表（50 词一页）。
 * 系统词书走服务端分页（`/wordbooks/system/:id`），自建词书接口一次给全量，
 * 就在前端切片 —— 自建词书上限 5000 词，一次拿完也不慢。
 */
export function WordBookPage() {
  const { bookId = '' } = useParams()
  const [search, setSearch] = useSearchParams()
  const pageParam = Number(search.get('page') ?? '0')
  const page = Number.isFinite(pageParam) && pageParam > 0 ? Math.floor(pageParam) : 0
  const qParam = search.get('q') ?? ''

  const [query, setQuery] = useState(qParam)
  const [notebookState, setNotebookState] = useState<Record<number, 'saving' | 'done' | 'error'>>({})
  const debounced = useDebounced(query, 260)

  const setPage = (next: number) => {
    const params = new URLSearchParams(search)
    if (next > 0) params.set('page', String(next))
    else params.delete('page')
    setSearch(params, { replace: true })
  }

  // 搜索词写进 URL：翻页、刷新、从练习页返回都能回到同一个位置
  useEffect(() => {
    const params = new URLSearchParams(search)
    if (debounced.trim()) params.set('q', debounced.trim())
    else params.delete('q')
    if (debounced.trim() !== qParam) params.delete('page')
    setSearch(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced])

  const metaState = useAsync<BookMeta | null>(async () => {
    const system = await api.wordbooks.system()
    const systemBook = system.items.find((item) => item.id === bookId)
    if (systemBook) return { kind: 'system', book: systemBook }
    const custom = await api.wordbooks.list()
    const customBook = custom.items.find((item) => item.id === bookId)
    if (customBook) return { kind: 'custom', book: customBook }
    return null
  }, [bookId])

  const meta = metaState.data ?? null
  const wordState = useAsync<{ words: WordSessionItem[]; total: number } | null>(async () => {
    if (!meta) return null
    if (meta.kind === 'system') {
      const result = await api.wordbooks.systemPage(bookId, {
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        q: qParam,
      })
      return { words: result.words, total: result.total }
    }
    const result = await api.wordbooks.get(bookId)
    const keyword = qParam.trim().toLowerCase()
    const filtered = keyword
      ? result.words.filter(
          (word) =>
            word.headword.toLowerCase().includes(keyword) ||
            word.meaningCn.toLowerCase().includes(keyword) ||
            word.pos.toLowerCase().includes(keyword),
        )
      : result.words
    return { words: filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), total: filtered.length }
  }, [meta?.kind, bookId, page, qParam])

  const words = wordState.data?.words ?? []
  const total = wordState.data?.total ?? meta?.book.wordCount ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1
  const to = Math.min(total, (page + 1) * PAGE_SIZE)

  // 首页、末页常驻，中间跟着当前页滑一窗，避免 16 页时只露出三个按钮
  const pageButtons = useMemo(() => {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index) as Array<number | 'gap'>
    const window = [page - 2, page - 1, page, page + 1, page + 2].filter((value) => value > 0 && value < pageCount - 1)
    const cleaned = Array.from(new Set([0, ...window, pageCount - 1])).sort((a, b) => a - b)
    const result: Array<number | 'gap'> = []
    cleaned.forEach((value, index) => {
      if (index > 0 && value - cleaned[index - 1] > 1) result.push('gap')
      result.push(value)
    })
    return result
  }, [pageCount, page])

  const setActive = async () => {
    if (!meta || meta.kind !== 'system') return
    await api.wordbooks.setActive(bookId)
    metaState.reload()
  }

  const addWord = async (word: WordSessionItem) => {
    setNotebookState((state) => ({ ...state, [word.id]: 'saving' }))
    try {
      await api.notebook.add({ headword: word.headword, contextEn: word.exampleEn || '' })
      setNotebookState((state) => ({ ...state, [word.id]: 'done' }))
    } catch {
      setNotebookState((state) => ({ ...state, [word.id]: 'error' }))
    }
  }

  if (metaState.error) {
    return (
      <div className="page word-book-page">
        <ErrorState message={metaState.error} onRetry={metaState.reload} />
      </div>
    )
  }

  if (!meta && metaState.loading) {
    return (
      <div className="page word-book-page">
        <LoadingBlock lines={6} />
      </div>
    )
  }

  if (!meta) {
    return (
      <div className="page word-book-page">
        <EmptyState
          eyebrow="BOOK NOT FOUND"
          title="找不到这本词书。"
          description="它可能已被删除；回到单词页看看还有哪些词书。"
        />
      </div>
    )
  }

  const title = meta.book.title
  // 自建词书没有级别，只有系统词书才有
  const level = meta.kind === 'system' ? meta.book.level : null

  return (
    <div className="page word-book-page">
      <PageHeader
        eyebrow={meta.kind === 'system' ? 'WORD BOOK · SYSTEM' : 'WORD BOOK · YOURS'}
        title={title}
        description={
          meta.kind === 'system'
            ? meta.book.subtitle || '按顺序排好的整本词表，点词展开释义与例句，也可以直接开练。'
            : meta.book.description || '你自己导入的词书。'
        }
        actions={
          <>
            <Link className="btn" to="/words">
              回单词页
            </Link>
            {meta.kind === 'system' && !meta.book.active ? (
              <button type="button" className="btn btn-ghost" onClick={() => void setActive()}>
                设为当前词书
              </button>
            ) : null}
            <Link
              className="btn btn-primary"
              to={`/words/session?deck=core&book=${encodeURIComponent(bookId)}&label=${encodeURIComponent(title)}&mode=spell`}
            >
              <IconKeyboard />
              练这本
            </Link>
          </>
        }
      />

      <section className="card word-book-toolbar-card">
        <div className="word-book-summary">
          <span className="word-book-summary-total">
            <strong>{meta.book.wordCount}</strong> 词
          </span>
          {level ? <Tag>{LEVEL_LABEL[level] ?? level}</Tag> : null}
          {meta.kind === 'system' && meta.book.active ? <Tag tone="warm">当前词书</Tag> : null}
          <span className="muted small">
            待复习 {meta.book.dueCount} · 未学 {meta.book.newCount}
          </span>
        </div>
        <label className="dict-search word-book-search">
          <IconSearch />
          <input
            type="search"
            value={query}
            placeholder="在这本里搜单词或中文释义"
            aria-label={`搜索${title}`}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(0)
            }}
          />
        </label>
        <p className="dict-count">
          {qParam ? `「${qParam}」命中 ${total} 个` : `共 ${total} 个词`}
          {total > PAGE_SIZE ? ` · 第 ${page + 1} / ${pageCount} 页` : ''}
        </p>
      </section>

      {wordState.error ? (
        <ErrorState message={wordState.error} onRetry={wordState.reload} />
      ) : wordState.loading && words.length === 0 ? (
        <LoadingBlock lines={8} />
      ) : words.length === 0 ? (
        <EmptyState
          eyebrow="NO MATCH"
          title="这本里没有匹配的词。"
          description="换个拼写或清空搜索；也可能是这本词书还是空的。"
        />
      ) : (
        <section className="card word-book-list-card">
          <ol className="book-word-list">
            {words.map((word, index) => {
              const state = notebookState[word.id]
              return (
                <li className="book-word-row" key={word.id}>
                  <span className="book-word-index">{page * PAGE_SIZE + index + 1}</span>
                  <div className="book-word-main">
                    <div className="book-word-title">
                      <strong>{word.headword}</strong>
                      <WordSpeaker word={word.headword} size="small" />
                      {word.phonetic ? <span className="dict-phonetic">{phoneticLabel(word.phonetic)}</span> : null}
                      {word.pos ? <span className="word-pos">{word.pos}</span> : null}
                      <span className={`mastery-badge box-${masteryBucket(word.box ?? 0)}`}>
                        {word.box ? masteryLabel(word.box) : '未学'}
                      </span>
                    </div>
                    <p className="book-word-meaning">{cleanMeaning(word.pos, word.meaningCn)}</p>
                    {word.exampleEn ? (
                      <p className="book-word-example">
                        {word.exampleEn}
                        {word.exampleSource ? (
                          <span className="example-source sample">{word.exampleSource}</span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="text-link small book-word-add"
                    disabled={state === 'saving' || state === 'done'}
                    onClick={() => void addWord(word)}
                  >
                    {state === 'saving'
                      ? '加入中…'
                      : state === 'done'
                        ? '已加入'
                        : state === 'error'
                          ? '重试'
                          : '加入生词本'}
                  </button>
                </li>
              )
            })}
          </ol>

          {pageCount > 1 ? (
            <div className="dict-pager book-word-pager">
              <button type="button" className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <div className="book-word-pages" role="group" aria-label="翻页">
                {pageButtons.map((item, index) =>
                  item === 'gap' ? (
                    <span key={`gap-${index}`} className="book-word-gap">
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={item === page ? 'book-word-page active' : 'book-word-page'}
                      aria-current={item === page ? 'page' : undefined}
                      onClick={() => setPage(item)}
                    >
                      {item + 1}
                    </button>
                  ),
                )}
              </div>
              <button
                type="button"
                className="btn"
                disabled={page >= pageCount - 1}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
              <span className="dict-range">
                {from}–{to} / {total}
              </span>
            </div>
          ) : null}
        </section>
      )}

      <p className="muted small word-book-foot">
        想换个方式记？<Link className="text-link" to={`/words/session?deck=core&book=${encodeURIComponent(bookId)}&label=${encodeURIComponent(title)}&mode=recall`}>认词模式</Link>
        {' '}只翻一遍看认不认识，<Link className="text-link" to={`/words/session?deck=core&book=${encodeURIComponent(bookId)}&label=${encodeURIComponent(title)}&mode=spell`}>拼写模式</Link>
        {' '}逐字母敲。<Link className="text-link" to="/dictionary">翻词典 <IconArrowRight /></Link>
      </p>
    </div>
  )
}
