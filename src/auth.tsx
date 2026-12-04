import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from './api'
import type { User } from '../shared/types'

interface AuthContextValue {
  user: User | null
  loading: boolean
  bootError: string | null
  refresh: () => Promise<void>
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, nickname: string) => Promise<void>
  logout: () => Promise<void>
  logoutEverywhere: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setBootError(null)
    // /auth/me 未登录时返回 200 + user:null，这里直接补建游客会话，
    // 不再靠 401 当信号（那会让首屏每次都留一条失败请求）。
    const result = await api.auth.me()
    if (result.user) {
      setUser(result.user)
      return
    }
    const guest = await api.auth.guest()
    setUser(guest.user)
  }, [])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        await refresh()
      } catch (error) {
        if (alive) {
          setBootError(error instanceof Error ? error.message : '无法连接后端服务')
        }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [refresh])

  // cookie 过期/被 logout-all 踢掉时，由 api.ts 统一抛出一次事件，这里补建游客会话，
  // 页面不用各自处理 401：用户看到的是「还在用，只是变回游客了」。
  useEffect(() => {
    let busy = false
    const onUnauthenticated = () => {
      // 正在做题时不能悄悄换成新游客：作答记录是挂在原会话上的，
      // 换一个游客等于把这次作答变成别人的，交上去也没处查、草稿永远存不进去。
      // 这里保留现状并广播事件，由练习页提示「重新登录后继续」。
      if (window.location.pathname.startsWith('/practice/')) {
        window.dispatchEvent(new CustomEvent('es:session-expired'))
        return
      }
      if (busy) return
      busy = true
      void refresh()
        .catch(() => undefined)
        .finally(() => {
          busy = false
        })
    }
    window.addEventListener('es:unauthenticated', onUnauthenticated)
    return () => window.removeEventListener('es:unauthenticated', onUnauthenticated)
  }, [refresh])

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.auth.login({ email, password })
    setUser(result.user)
  }, [])

  const register = useCallback(async (email: string, password: string, nickname: string) => {
    const result = await api.auth.register({ email, password, nickname })
    setUser(result.user)
  }, [])

  const logout = useCallback(async () => {
    await api.auth.logout()
    const result = await api.auth.guest()
    setUser(result.user)
  }, [])

  // 退出所有设备：服务端把令牌版本 +1，别的设备下次请求就 401；这台切回游客。
  const logoutEverywhere = useCallback(async () => {
    await api.auth.logoutAll()
    const result = await api.auth.guest()
    setUser(result.user)
  }, [])

  const value = useMemo(
    () => ({ user, loading, bootError, refresh, login, register, logout, logoutEverywhere }),
    [user, loading, bootError, refresh, login, register, logout, logoutEverywhere],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
