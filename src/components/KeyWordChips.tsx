import { useEffect, useState } from 'react'
import { api } from '../api'
import { useToast } from '../toast'
import type { LookupEntry } from '../../shared/types'
import { IconCheck, IconPlus } from './Icons'
import { WordSpeaker } from './WordSpeaker'

interface Entry {
  headword: string
  word: LookupEntry | null
  loading: boolean
  adding: boolean
  added: boolean
}

export function KeyWordChips({
  words,
  questionId,
  contextEn,
}: {
  words: string[]
  questionId: number
  contextEn: string
}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const { show } = useToast()

  useEffect(() => {
    let alive = true
    const unique = [...new Set(words)]
    setEntries(unique.map((headword) => ({ headword, word: null, loading: true, adding: false, added: false })))
    Promise.all(
      unique.map(async (headword) => {
        try {
          const result = await api.words.lookup(headword)
          return { headword, word: result.entry }
        } catch {
          return { headword, word: null }
        }
      }),
    ).then((results) => {
      if (!alive) return
      setEntries(
        results.map((result) => ({
          headword: result.headword,
          word: result.word,
          loading: false,
          adding: false,
          added: Boolean(result.word?.inNotebook),
        })),
      )
    })
    return () => {
      alive = false
    }
  }, [words, questionId])

  const add = async (entry: Entry) => {
    if (entry.added || entry.adding) return
    setEntries((current) =>
      current.map((item) => (item.headword === entry.headword ? { ...item, adding: true } : item)),
    )
    try {
      await api.notebook.add({
        headword: entry.headword,
        form: entry.headword,
        contextEn,
        questionId,
      })
      setEntries((current) =>
        current.map((item) =>
          item.headword === entry.headword
            ? { ...item, adding: false, added: true }
            : item,
        ),
      )
      show(`已把 ${entry.headword} 放进生词本`, 'success')
    } catch (error) {
      setEntries((current) =>
        current.map((item) =>
          item.headword === entry.headword ? { ...item, adding: false } : item,
        ),
      )
      show(error instanceof Error ? error.message : '加入生词本失败', 'error')
    }
  }

  const addAll = async () => {
    for (const entry of entries) {
      if (!entry.added && !entry.adding) {
        await add(entry)
      }
    }
  }

  if (!words.length) return null

  return (
    <div className="key-words-block">
      <div className="key-words-head">
        <span className="eyebrow">KEY WORDS</span>
        {entries.some((entry) => !entry.added && entry.word) ? (
          <button className="text-link small" onClick={addAll}>
            全部加入
          </button>
        ) : null}
      </div>
      <div className="key-word-chips">
        {entries.map((entry) => (
          <div className={`key-word-chip${entry.added ? ' added' : ''}`} key={entry.headword}>
            <div className="key-word-copy">
              <strong>{entry.headword}</strong>
              {entry.word ? (
                <>
                  {entry.word.pos ? <span className="word-pos">{entry.word.pos}</span> : null}
                  <p>{entry.word.meaningCn}</p>
                </>
              ) : (
                <p>{entry.loading ? '查询中…' : '词典暂未收录'}</p>
              )}
            </div>
            <div className="key-word-actions">
              {entry.word ? <WordSpeaker word={entry.headword} size="small" /> : null}
              <button
                className={`mini-add${entry.added ? ' added' : ''}`}
                onClick={() => add(entry)}
                disabled={!entry.word || entry.added || entry.adding}
              >
                {entry.added ? <IconCheck /> : <IconPlus />}
                {entry.added ? '已加入' : entry.adding ? '加入中' : '生词本'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
