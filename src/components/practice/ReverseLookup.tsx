import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import type { ReverseEntry } from '../../../shared/types'

/**
 * 中 → 英反查。
 *
 * 翻译题给的是中文（「天宫空间站是中国首个太空实验室…」），学生要写英文，
 * 而原来的查词面板只认英文词条。这里给一个小输入框：打中文，按释义反查词条。
 * 只读词典，不建词条、不进生词本 —— 它是「想不起来某个词」时的辅助。
 */
/** 词典里的释义常自带词性前缀（
. 举起,电梯…），和右边的 pos 重复，去掉。 */
function cleanMeaning(meaning: string, pos: string): string {
  const text = meaning.trim()
  if (!pos) return text
  const prefix = text.slice(0, pos.length)
  if (prefix.toLowerCase() !== pos.toLowerCase()) return text
  return text.slice(pos.length).replace(/^[\s.．,，]+/, '')
}

export function ReverseLookup() {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<ReverseEntry[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const seq = useRef(0)

  useEffect(() => {
    const text = query.trim()
    if (!text) {
      setItems([])
      setStatus('idle')
      return
    }
    const current = ++seq.current
    setStatus('loading')
    const timer = window.setTimeout(() => {
      api.words
        .reverse(text)
        .then((result) => {
          if (current !== seq.current) return
          setItems(result.items)
          setStatus('idle')
        })
        .catch(() => {
          if (current !== seq.current) return
          setStatus('error')
        })
    }, 280)
    return () => window.clearTimeout(timer)
  }, [query])

  return (
    <div className="reverse-lookup">
      <label className="reverse-lookup-field">
        <span className="eyebrow">中 → 英</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="打一个中文词，比如「空间站」「缓解」"
          aria-label="按中文释义反查英文词条"
        />
      </label>
      {status === 'loading' ? <p className="micro-note">正在找…</p> : null}
      {status === 'error' ? <p className="micro-note">反查失败，稍后再试。</p> : null}
      {status === 'idle' && query.trim() && !items.length ? (
        <p className="micro-note">词典里没有匹配的释义，换个说法或查英文原词。</p>
      ) : null}
      {items.length ? (
        <ul className="reverse-list">
          {items.map((item) => (
            <li key={`${item.headword}-${item.core ? 'core' : 'dict'}`}>
              <span className="reverse-word">{item.headword}</span>
              {item.pos ? <span className="reverse-pos">{item.pos}</span> : null}
              <span className="reverse-meaning">{cleanMeaning(item.meaningCn, item.pos)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
