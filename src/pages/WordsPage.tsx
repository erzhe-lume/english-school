import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useToast } from '../toast'
import { masteryLabel } from '../lib/format'
import { getAccent, setAccent, speak, speechAvailable, type Accent } from '../lib/speech'
import { MasteryBars } from '../components/Charts'
import { CardHead, ErrorState, LoadingBlock, Modal, PageHeader, Tag } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import {
  IconArrowRight,
  IconBook,
  IconChevronDown,
  IconKeyboard,
  IconNotebook,
  IconPlus,
  IconSpeaker,
  IconTrash,
} from '../components/Icons'
import type { SystemWordBook, WordSessionItem } from '../../shared/types'
import { parseWordbookFile, type ImportedWordBook } from '../lib/wordbook-import'

export function WordsPage() {
  const dashboardState = useAsync(() => api.dashboard.get().then((result) => result.dashboard), [])
  const systemBooksState = useAsync(() => api.wordbooks.system().then((result) => result.items), [])
  const customBooksState = useAsync(async () => {
    const list = await api.wordbooks.list()
    const books = await Promise.all(
      list.items.map(async (book) => ({
        ...book,
        words: (await api.wordbooks.get(book.id)).words,
      })),
    )
    return { books, hiddenSystem: list.hiddenSystem ?? [] }
  }, [])
  const { show } = useToast()
  const [accent, setAccentState] = useState<Accent>(getAccent())
  const [openBookId, setOpenBookId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importTitle, setImportTitle] = useState('')
  const [importDescription, setImportDescription] = useState('')
  const [importFile, setImportFile] = useState('')
  const [importBook, setImportBook] = useState<ImportedWordBook | null>(null)
  const [importError, setImportError] = useState('')
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const systemBooks = systemBooksState.data ?? []
  const customBooks = customBooksState.data?.books ?? []
  const hiddenSystem = customBooksState.data?.hiddenSystem ?? []
  const loading = dashboardState.loading || systemBooksState.loading || customBooksState.loading
  const error = dashboardState.error || systemBooksState.error || customBooksState.error

  if (loading) return <LoadingBlock lines={6} />
  if (error) {
    return (
      <ErrorState
        message={error}
        onRetry={() => {
          dashboardState.reload()
          systemBooksState.reload()
          customBooksState.reload()
        }}
      />
    )
  }

  const dashboard = dashboardState.data
  if (!dashboard) return null
  const learned = dashboard.mastery.reduce((sum, value) => sum + value, 0)
  const unlimitedGoal = dashboard.dailyGoal <= 0
  const dailyGoal = Math.max(1, dashboard.dailyGoal)
  const goalProgress = unlimitedGoal
    ? 0
    : Math.min(100, Math.round((dashboard.todayWords / dailyGoal) * 100))
  const hasStudyWords = dashboard.dueWords > 0 || dashboard.newWords > 0

  const chooseAccent = (next: Accent) => {
    setAccentState(next)
    setAccent(next)
    if (speechAvailable()) speak('Vocabulary', next)
    show(next === 'uk' ? '已切换为英音' : '已切换为美音', 'info')
  }

  const now = Date.now()
  const hiddenSystemSet = new Set(hiddenSystem)
  const toRow = (book: SystemWordBook) => ({
    id: book.id,
    title: book.title,
    level: book.level === 'cet4' ? 'CET-4' : 'CET-6',
    meta: book.subtitle,
    count: book.wordCount,
    due: book.dueCount,
    fresh: book.newCount,
    active: book.active,
    custom: false,
  })
  const visibleSystemBooks = systemBooks.filter((book) => !hiddenSystemSet.has(book.id)).map(toRow)
  const removedSystemBooks = systemBooks.filter((book) => hiddenSystemSet.has(book.id)).map(toRow)
  const customBookRows = customBooks.map((book) => ({
    id: book.id,
    title: book.title,
    level: '自定义',
    meta: book.source ? `导入 · ${book.source}` : '外部词书',
    count: book.words.length,
    due: book.words.filter((word) => word.dueAt && Date.parse(word.dueAt) <= now).length,
    fresh: book.words.filter((word) => !word.dueAt && !word.box).length,
    active: false,
    custom: true,
  }))
  const wordBooks = [...visibleSystemBooks, ...customBookRows]

  const activateBook = async (bookId: string, title: string) => {
    try {
      await api.wordbooks.setActive(bookId)
      show(`已切换到「${title}」`, 'info')
      systemBooksState.reload()
      dashboardState.reload()
    } catch (cause) {
      show(cause instanceof Error ? cause.message : '切换失败', 'error')
    }
  }

  const chooseImportFile = async (file: File | null) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      setImportError('文件超过 2MB，请先拆分。')
      return
    }
    try {
      const parsed = parseWordbookFile(await file.text(), file.name)
      if (!parsed.words.length) {
        setImportError('没有读到英文单词；请检查 CSV/JSON 格式。')
        setImportBook(parsed)
        setImportFile(file.name)
        return
      }
      if (parsed.words.length > 5000) {
        setImportError('一次最多导入 5000 个词。')
        return
      }
      setImportBook(parsed)
      setImportFile(file.name)
      setImportTitle(parsed.title)
      setImportDescription(parsed.description)
      setImportError('')
    } catch {
      setImportError('文件解析失败；支持 JSON、CSV、TSV、TXT。')
    } finally {
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const importWordBook = async () => {
    if (!importBook || !importBook.words.length || !importTitle.trim()) return
    setImporting(true)
    setImportError('')
    try {
      const result = await api.wordbooks.import({
        title: importTitle.trim(),
        description: importDescription.trim(),
        source: importFile,
        words: importBook.words,
      })
      setImportOpen(false)
      setImportBook(null)
      setOpenBookId(result.book.id)
      customBooksState.reload()
      show(`已导入 ${result.imported} 个词`, 'success')
    } catch (error) {
      setImportError(error instanceof Error ? error.message : '导入失败')
    } finally {
      setImporting(false)
    }
  }

  const removeCustomBook = async (bookId: string, title: string) => {
    if (!window.confirm(`删除词书「${title}」？已导入的复习记录不会跟着删除，但词表会移除。`)) return
    try {
      await api.wordbooks.remove(bookId)
      setOpenBookId(null)
      const snapshot = customBooksState.data
      if (snapshot) {
        customBooksState.setData({
          ...snapshot,
          books: snapshot.books.filter((book) => book.id !== bookId),
        })
      } else {
        customBooksState.reload()
      }
      show('词书已删除', 'info')
    } catch (error) {
      show(error instanceof Error ? error.message : '删除失败', 'error')
    }
  }

  const removeSystemBook = async (bookId: string, title: string) => {
    if (
      !window.confirm(
        `删除本地词书「${title}」？会从词书列表移除，可在下方恢复；核心词和每日计划不受影响。`,
      )
    )
      return
    try {
      await api.wordbooks.hideSystem(bookId)
      setOpenBookId(null)
      const snapshot = customBooksState.data
      if (snapshot) {
        customBooksState.setData({
          ...snapshot,
          hiddenSystem: [...new Set([...snapshot.hiddenSystem, bookId])],
        })
      } else {
        customBooksState.reload()
      }
      show('已从词书列表移除', 'info')
    } catch (error) {
      show(error instanceof Error ? error.message : '删除失败', 'error')
    }
  }

  const restoreSystemBook = async (bookId: string, title: string) => {
    try {
      await api.wordbooks.restoreSystem(bookId)
      const snapshot = customBooksState.data
      if (snapshot) {
        customBooksState.setData({
          ...snapshot,
          hiddenSystem: snapshot.hiddenSystem.filter((id) => id !== bookId),
        })
      } else {
        customBooksState.reload()
      }
      show(`已恢复「${title}」`, 'info')
    } catch (error) {
      show(error instanceof Error ? error.message : '恢复失败', 'error')
    }
  }

  return (
    <div className="page words-page">
      <PageHeader
        eyebrow="WORDS"
        title="把词放回句子里记。"
        description="核心词和阅读生词放在同一张词单里；拼写逐字母校验，认词先想再看。"
        actions={
          <div className="accent-switch" role="group" aria-label="单词发音口音">
            <span className="accent-switch-label">
              <IconSpeaker />
              发音
            </span>
            <button
              type="button"
              className={accent === 'us' ? 'active' : ''}
              onClick={() => chooseAccent('us')}
              aria-pressed={accent === 'us'}
              title="美音"
            >
              美音
            </button>
            <button
              type="button"
              className={accent === 'uk' ? 'active' : ''}
              onClick={() => chooseAccent('uk')}
              aria-pressed={accent === 'uk'}
              title="英音"
            >
              英音
            </button>
          </div>
        }
      />

      <section className="card words-daily" aria-label="今日词单">
        <div className="words-daily-main">
          <div className="words-daily-top">
            <span className="eyebrow">TODAY'S WORDS</span>
            <Tag tone={dashboard.streak > 0 ? 'warm' : 'default'}>
              {dashboard.streak > 0 ? `连续 ${dashboard.streak} 天` : '今天开始'}
            </Tag>
          </div>
          <div className="words-daily-numbers">
            <div className="words-daily-stat">
              <strong>{dashboard.dueWords}</strong>
              <span>待复习</span>
            </div>
            <span className="words-daily-plus" aria-hidden="true">+</span>
            <div className="words-daily-stat">
              <strong>{dashboard.newWords}</strong>
              <span>未学</span>
            </div>
            <div className="words-daily-goal">
              <span>今日目标</span>
              <strong>
                {dashboard.todayWords} <small>/ {unlimitedGoal ? '不限' : dashboard.dailyGoal}</small>
              </strong>
            </div>
          </div>
          {unlimitedGoal ? null : (
            <div
              className="progress-line"
              role="progressbar"
              aria-label="今日目标完成进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={goalProgress}
            >
              <span style={{ width: `${goalProgress}%` }} />
            </div>
          )}
          <p className="words-daily-note">
            {unlimitedGoal ? '不限量；' : ''}
            {dashboard.dueWords > 0
              ? `先清 ${dashboard.dueWords} 个到期词，再学新词。`
              : dashboard.newWords > 0
                ? '今天没有到期词，从新词开始。'
                : '今日词单已经清空，可以去真题里捡几个生词。'}
          </p>
        </div>
        <div className="words-daily-actions">
          {hasStudyWords ? (
            <>
              <Link className="btn btn-primary" to="/words/session?deck=all&mode=spell">
                <IconKeyboard />
                {dashboard.dueWords > 0 ? '开始今日复习' : '开始学新词'}
              </Link>
              <Link className="btn btn-ghost" to="/words/session?deck=all&mode=recall">
                只认词
              </Link>
            </>
          ) : (
            <>
              <Link className="btn btn-primary" to="/papers">
                去真题捡词
                <IconArrowRight />
              </Link>
              {dashboard.notebookCount > 0 ? (
                <Link className="btn btn-ghost" to="/notebook">
                  打开生词本
                </Link>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section className="deck-grid">
        <article className="card deck-card core-deck">
          <div className="deck-head">
            <span className="deck-icon"><IconBook /></span>
            <span className="eyebrow">CORE</span>
          </div>
          <h2>真题核心词</h2>
          <p className="muted">
            当前词书 {dashboard.wordBook ? `「${dashboard.wordBook.title}」${dashboard.wordBook.total} 词` : '未选择'} ·
            待复习 {dashboard.coreDueWords} · 未学 {dashboard.newWords}
          </p>
          <div className="deck-stats">
            <span><strong>{learned}</strong> 已学</span>
            <span><strong>{dashboard.mastery[5]}</strong> 很熟</span>
          </div>
          <div className="button-row">
            <Link className="btn btn-primary" to="/words/session?deck=core&mode=spell">
              <IconKeyboard />
              键盘拼写
            </Link>
            <Link className="btn btn-ghost" to="/words/session?deck=core&mode=recall">
              认词
            </Link>
          </div>
        </article>

        <article className="card deck-card notebook-deck">
          <div className="deck-head">
            <span className="deck-icon"><IconNotebook /></span>
            <span className="eyebrow">FROM PAPERS</span>
          </div>
          <h2>真题生词</h2>
          <p className="muted">
            {dashboard.notebookCount > 0
              ? '做题时从解析里加入的词。它们会自动排进复习队列，并保留来源原句。'
              : '还没有生词。阅读时遇到不认识的词，点一下就能带着原句收进来。'}
          </p>
          <div className="deck-stats">
            <strong>{dashboard.notebookCount}</strong>
            <span>个生词</span>
          </div>
          {dashboard.notebookCount === 0 ? (
            <div className="notebook-path" aria-label="收集生词的步骤">
              <span>打开阅读</span>
              <span className="notebook-path-arrow" aria-hidden="true">→</span>
              <span>点生词</span>
              <span className="notebook-path-arrow" aria-hidden="true">→</span>
              <span>加入生词本</span>
            </div>
          ) : null}
          <div className="button-row">
            {dashboard.notebookCount > 0 ? (
              <>
                <Link className="btn btn-primary" to="/words/session?deck=notebook&mode=spell">
                  <IconKeyboard />
                  拼写生词
                </Link>
                <Link className="btn btn-ghost" to="/words/session?deck=notebook&mode=recall">
                  认词
                </Link>
                <Link className="text-link" to="/notebook">
                  打开生词本
                  <IconArrowRight />
                </Link>
              </>
            ) : (
              <Link className="btn btn-primary" to="/papers">
                去真题捡词
                <IconArrowRight />
              </Link>
            )}
          </div>
        </article>
      </section>

      <section className="card word-books-card">
        <div className="word-books-head">
          <div>
            <span className="eyebrow">WORD BOOKS</span>
            <h2>词书</h2>
          </div>
          <div className="word-books-head-actions">
            <span className="muted small">按套收起，展开看词表</span>
            <button
              type="button"
              className="btn btn-ghost small"
              onClick={() => {
                setImportBook(null)
                setImportTitle('')
                setImportDescription('')
                setImportFile('')
                setImportError('')
                setImportOpen(true)
              }}
            >
              <IconPlus />
              导入词书
            </button>
          </div>
        </div>
        <div className="word-book-list">
          {wordBooks.map((book) => {
            const open = openBookId === book.id
            const panelId = `wordbook-panel-${book.id}`
            return (
              <article className={`word-book${open ? ' is-open' : ''}`} key={book.id}>
                <h3 className="word-book-heading">
                  <button
                    type="button"
                    className="word-book-toggle"
                    aria-label={`${book.title}，${book.level}，${book.meta}，${book.count} 个词`}
                    aria-expanded={open}
                    aria-controls={open ? panelId : undefined}
                    onClick={() => setOpenBookId(open ? null : book.id)}
                  >
                    <span className="word-book-spine" aria-hidden="true" />
                    <span className="word-book-icon" aria-hidden="true">
                      <IconBook />
                    </span>
                    <span className="word-book-copy">
                      <span className="word-book-title-row">
                        <span className="word-book-title">{book.title}</span>
                        <span className="word-book-level">{book.level}</span>
                        {book.active ? <span className="word-book-active">当前</span> : null}
                      </span>
                      <span className="word-book-meta">{book.meta}</span>
                    </span>
                    <span className="word-book-side">
                      <span className="word-book-total">
                        <strong>{book.count}</strong>
                        <small>词</small>
                      </span>
                      <span className="word-book-chevron" aria-hidden="true">
                        <IconChevronDown />
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="word-book-delete"
                    title={`删除词书「${book.title}」`}
                    aria-label={`删除词书「${book.title}」`}
                    onClick={() =>
                      book.custom
                        ? removeCustomBook(book.id, book.title)
                        : removeSystemBook(book.id, book.title)
                    }
                  >
                    <IconTrash />
                  </button>
                </h3>
                {open ? (
                  <WordBookPanel
                    id={panelId}
                    label={`${book.title}词表`}
                    bookTitle={book.title}
                    bookId={book.id}
                    total={book.count}
                    due={book.due}
                    fresh={book.fresh}
                    custom={book.custom}
                    active={book.active}
                    onActivate={
                      book.custom ? undefined : () => activateBook(book.id, book.title)
                    }
                    onDelete={() =>
                      book.custom
                        ? removeCustomBook(book.id, book.title)
                        : removeSystemBook(book.id, book.title)
                    }
                  />
                ) : null}
              </article>
            )
          })}
        </div>
        {wordBooks.length === 0 ? (
          <p className="muted empty-inline word-books-empty">
            词书都已移除，可以在下方恢复，或导入一本自己的词书。
          </p>
        ) : null}
        {removedSystemBooks.length > 0 ? (
          <div className="word-book-restore">
            <span>已移除 {removedSystemBooks.length} 本本地词书</span>
            <div className="word-book-restore-actions">
              {removedSystemBooks.map((book) => (
                <button
                  type="button"
                  className="text-link small"
                  key={book.id}
                  onClick={() => restoreSystemBook(book.id, book.title)}
                >
                  恢复「{book.title}」
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="two-column-lower">
        <article className="card mastery-card">
          <CardHead eyebrow="MASTERY" aside={<span className="muted small">五个盒子，间隔复习</span>} />
          <MasteryBars mastery={dashboard.mastery} newWords={dashboard.newWords} />
          <p className="micro-note">
            一次拼对 → 进下一盒；有错误或提示 → 留在原盒；查看答案 → 回到待复习。
          </p>
        </article>

        <article className="card how-card">
          <CardHead eyebrow="HOW IT WORKS" />
          <ol className="how-list">
            <li><span>01</span><p><strong>先看释义</strong>中文、词性和例句一起出现，先知道这个词在说什么。</p></li>
            <li><span>02</span><p><strong>再敲字母</strong>拼错不会前进，三次错误自动给一个字母；Tab 也可以提示。</p></li>
            <li><span>03</span><p><strong>回流真题</strong>从阅读解析加入的生词会带着原句，回到这里继续复习。</p></li>
            <li><span>04</span><p><strong>到期优先</strong>先清到期词，再学新词；一轮按每日目标，不贪多。</p></li>
          </ol>
        </article>
      </section>

      <Modal
        open={importOpen}
        title="导入词书"
        onClose={() => (importing ? null : setImportOpen(false))}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setImportOpen(false)} disabled={importing}>
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={importWordBook}
              disabled={importing || !importBook?.words.length || !importTitle.trim()}
            >
              {importing ? '导入中…' : `导入 ${importBook?.words.length || 0} 词`}
            </button>
          </>
        }
      >
        <input
          ref={importInputRef}
          type="file"
          accept=".json,.csv,.tsv,.txt,application/json,text/csv,text/plain"
          hidden
          onChange={(event) => chooseImportFile(event.target.files?.[0] || null)}
        />
        <label className="settings-input">
          <span>词书名称</span>
          <input
            value={importTitle}
            onChange={(event) => setImportTitle(event.target.value)}
            maxLength={60}
            placeholder="例如：考研核心词"
          />
        </label>
        <label className="settings-input">
          <span>说明（可选）</span>
          <input
            value={importDescription}
            onChange={(event) => setImportDescription(event.target.value)}
            maxLength={200}
            placeholder="来源或范围"
          />
        </label>
        <div className="wordbook-file-row">
          <button className="btn btn-ghost" onClick={() => importInputRef.current?.click()}>
            选择文件
          </button>
          <span className="muted small">{importFile || '支持 JSON / CSV / TSV / TXT'}</span>
        </div>
        <p className="micro-note">
          CSV 表头可用 word/headword、meaning/meaningCn、phonetic、pos、exampleEn、exampleCn；没有表头时按
          「单词, 释义, 音标, 词性, 例句」读取。一次最多 5000 词，文件不超过 2MB。
        </p>
        {importBook?.words.length ? (
          <p className="wordbook-import-preview">
            已读取 {importBook.words.length} 词 · 前几个：
            {importBook.words.slice(0, 5).map((word) => word.headword).join('、')}
          </p>
        ) : null}
        {importError ? <p className="form-error">{importError}</p> : null}
      </Modal>
    </div>
  )
}

function WordBookPanel({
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
            <span className={`mastery-badge box-${word.box ?? 0}`}>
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
