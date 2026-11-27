import { useCallback, useEffect, useState } from 'react'

interface AsyncState<T> {
  data: T | null
  loading: boolean
  error: string | null
}

export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    loading: true,
    error: null,
  })
  const [version, setVersion] = useState(0)

  const reload = useCallback(() => setVersion((value) => value + 1), [])

  useEffect(() => {
    let alive = true
    // deps 一变就取消上一轮请求：慢网络下「先发后到」的旧响应不该再写回状态，
    // 同时也让组件卸载后不再挂着一条没有接收方的连接。
    const controller = new AbortController()
    setState((current) => ({ ...current, loading: true, error: null }))
    load(controller.signal)
      .then((data) => {
        if (alive) setState({ data, loading: false, error: null })
      })
      .catch((error: unknown) => {
        if (!alive) return
        // 主动取消不算失败，保持当前状态即可
        if (controller.signal.aborted) return
        setState((current) => ({
          ...current,
          loading: false,
          error: error instanceof Error ? error.message : '加载失败',
        }))
      })
    return () => {
      alive = false
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version])

  return { ...state, reload, setData: (data: T) => setState({ data, loading: false, error: null }) }
}
