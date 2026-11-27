import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api, ApiError } from './api'
import type { User } from '../shared/types'

interface AuthContextValue {
  user: User | null
  loading: boolean
  bootError: string | null
  refresh: () => Promise<void>
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, nickname: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setBootError(null)
    try {
      const result = await api.auth.me()
      setUser(result.user)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        const result = await api.auth.guest()
        setUser(result.user)
      } else {
        throw error
      }
    }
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

  const value = useMemo(
    () => ({ user, loading, bootError, refresh, login, register, logout }),
    [user, loading, bootError, refresh, login, register, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
