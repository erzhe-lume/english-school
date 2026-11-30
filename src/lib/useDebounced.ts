import { useEffect, useState } from 'react'

/**
 * 输入框的防抖值。搜词典时每敲一个字母都发请求太吵，
 * 260ms 之后再对齐一次，既不会卡手感也不会打满接口。
 */
export function useDebounced<T>(value: T, delay = 260): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}
