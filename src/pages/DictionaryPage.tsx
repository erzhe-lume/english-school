import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuthGate } from '../lib/authGate'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useDebounced } from '../lib/useDebounced'
import { cleanMeaning, examTags, phoneticLabel, posLabel } from '../lib/wordText'
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '../components/ui'
import { WordSpeaker } from '../components/WordSpeaker'
import { IconArrowRight, IconSearch } from '../components/Icons'
import type { DictionaryItem, DictionaryLevel } from '../../shared/types'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const PAGE_SIZE = 60

// 「通用」不单列：全部本来就包含它，多一个 chip 只会让人以为筛全部会漏词
const LEVELS: Array<{ value: 'all' | DictionaryLevel; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'cet4', label: '四级' },
  { value: 'cet6', label: '六级' },
]

const LEVEL_LABEL: Record<DictionaryLevel, string> = {
  cet4: '四级',
  cet6: '六级',
  general: '通用',
}

/**
 * 词典页：查所有词 —— 词书里的词（hello 这种只在词书、不在 ECDICT 的也在）
 * 与 ECDICT 的 11,237 条合并。每个词只归一级：四级 / 六级 / 通用，
 * 所以「筛四级」出来的都是真的四级词，不会和六级互相覆盖。
 */
export function DictionaryPage() {
  const [query, setQuery] = useState('')
  const [letter, setLetter] = useState('')
  const [level, setLevel] = useState<'all' | DictionaryLevel>('all')
  const [page, setPage] = useState(0)
  const gate = useAuthGate()
  const [saving, setSaving] = useState<Record<string, 'saving' | 'done' | 'error'>>({})
  const debounced = useDebounced(query, 260)

  const { data, loading, error, reload } = useAsync(
    () =>
      api.words.dict({
        q: debounced.trim(),
        level,
        letter: debounced.trim() ? '' : letter,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      }),
    [debounced, level, letter, page],
  )

  const items = useMemo(() => data?.items ?? [], [data?.items])
  const total = data?.total ?? 0
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1
  const to = Math.min(total, (page + 1) * PAGE_SIZE)
  const keyword = debounced.trim()

  const addToNotebook = async (item: DictionaryItem) => {
    setSaving((state) => ({ ...state, [item.headword]: 'saving' }))
    try {
      await api.notebook.add({ headword: item.headword, contextEn: '' })
      setSaving((state) => ({ ...state, [item.headword]: 'done' }))
    } catch {
      setSaving((state) => ({ ...state, [item.headword]: 'error' }))
    }
  }

  return (
    <div className="page dictionary-page">
      <PageHeader
        eyebrow="DICTIONARY"
        title="翻词典，也是一种复习。"
        description="所有词都在这里：词书里的词和 ECDICT 的释义合并检索；每个词只归一级（四级 / 六级），大纲外的词只在「全部」里出现。中文释义也能搜。"
        actions={
          <Link className="btn" to="/words">
            去背单词 <IconArrowRight />
          </Link>
        }
      />

      <section className="card dict-toolbar">
        <label className="dict-search">
          <IconSearch />
          <input
            type="search"
            value={query}
            placeholder="输入英文词或中文释义，例如 hello / abandon / 放弃"
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(0)
            }}
            aria-label="搜索词典"
          />
        </label>
        <div className="dict-filters">
          <div className="filter-chips" role="group" aria-label="按级别">
            {LEVELS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={level === value ? 'filter-chip active' : 'filter-chip'}
                aria-pressed={level === value}
                onClick={() => {
                  setLevel(value)
                  setPage(0)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="dict-count">
            {loading ? '查找中…' : keyword ? `「${keyword}」命中 ${total} 条` : `共 ${total} 条`}
          </p>
        </div>
        <div className="dict-letters" role="group" aria-label="按首字母">
          <button
            type="button"
            className={letter === '' ? 'dict-letter active' : 'dict-letter'}
            aria-pressed={letter === ''}
            onClick={() => {
              setLetter('')
              setPage(0)
            }}
          >
            全部
          </button>
          {LETTERS.map((item) => (
            <button
              key={item}
              type="button"
              className={letter === item.toLowerCase() ? 'dict-letter active' : 'dict-letter'}
              aria-pressed={letter === item.toLowerCase()}
              disabled={Boolean(keyword)}
              onClick={() => {
                setLetter(item.toLowerCase())
                setPage(0)
              }}
            >
              {item}
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && items.length === 0 ? (
        <LoadingBlock lines={8} />
      ) : items.length === 0 ? (
        <EmptyState
          eyebrow="NO MATCH"
          title="词典里没有匹配的词条。"
          description="换个拼写或换成中文释义再搜；也可以只按首字母翻。"
        />
      ) : (
        <section className="card dict-list-card">
          <ol className="dict-list">
            {items.map((item: DictionaryItem) => {
              const state = saving[item.headword]
              return (
                <li key={item.headword} className="dict-row">
                  <div className="dict-word">
                    <strong>{item.headword}</strong>
                    <WordSpeaker word={item.headword} />
                    {item.phonetic ? <span className="dict-phonetic">{phoneticLabel(item.phonetic)}</span> : null}
                    {item.level === 'general' ? null : (
                      <span className={`dict-level ${item.level}`}>{LEVEL_LABEL[item.level]}</span>
                    )}
                  </div>
                  <p className="dict-meaning">
                    {item.pos ? <em>{posLabel(item.pos)}</em> : null} {cleanMeaning(item.pos, item.meaningCn)}
                  </p>
                  <div className="dict-tags">
                    {examTags(item.tags).map((tag) => (
                      <span key={tag.key} className="dict-tag">
                        {tag.label}
                      </span>
                    ))}
                    <button
                      type="button"
                      className="text-link dict-add"
                      disabled={state === 'saving' || state === 'done'}
                      onClick={() => gate(() => void addToNotebook(item))}
                    >
                      {state === 'saving'
                        ? '加入中…'
                        : state === 'done'
                          ? '已加入生词本'
                          : state === 'error'
                            ? '加入失败，重试'
                            : '加入生词本'}
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
          {total > PAGE_SIZE ? (
            <div className="dict-pager">
              <button
                type="button"
                className="btn"
                disabled={page === 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
              >
                上一页
              </button>
              <span className="dict-range">
                {from}–{to} / {total}
              </span>
              <button
                type="button"
                className="btn"
                disabled={to >= total}
                onClick={() => setPage((value) => value + 1)}
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      )}
    </div>
  )
}
