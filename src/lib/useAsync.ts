import { useCallback, useEffect, useState } from 'react'

interface AsyncState<T> {
  data: T | null
  loading: boolean
  error: string | null
}

/**
 * 注意：load 不收 AbortSignal。
 * 曾经这里传过一个 signal，但 15 个调用点一个都没往下传（TypeScript 允许少参数，
 * 所以漏传零报错），`controller.abort()` 全是死代码。既然没人接，就别在签名上承诺
 * 「可以取消」——同一个组件内的 state 覆盖由下面的 alive 标记兜住。
 */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    loading: true,
    error: null,
  })
  const [version, setVersion] = useState(0)

  const reload = useCallback(() => setVersion((value) => value + 1), [])

  useEffect(() => {
    let alive = true
    // deps 一变，上一轮的响应就作废：慢网络下「先发后到」的旧结果不该再写回状态。
    setState((current) => ({ ...current, loading: true, error: null }))
    load()
      .then((data) => {
        if (alive) setState({ data, loading: false, error: null })
      })
      .catch((error: unknown) => {
        if (!alive) return
        setState((current) => ({
          ...current,
          loading: false,
          error: error instanceof Error ? error.message : '加载失败',
        }))
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version])

  return { ...state, reload, setData: (data: T) => setState({ data, loading: false, error: null }) }
}
