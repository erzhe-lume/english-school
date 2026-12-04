import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { useToast } from '../toast'
import { PageHeader } from '../components/ui'
import { IconArrowRight, IconChevronLeft, IconUser } from '../components/Icons'

export function LoginPage() {
  const { user, login, register } = useAuth()
  const { show } = useToast()
  const navigate = useNavigate()
  // ?next=... 是「被拦下来之前想去的地方」，登录完直接送回去，不用再自己找一遍。
  // 但只接受站内路径：?next=//evil.com 这种协议相对地址交给 history.pushState
  // 会抛 SecurityError（浏览器把它当成跨域跳转），也等于给了一个开放重定向。
  const [params] = useSearchParams()
  const requestedNext = params.get('next') || ''
  const next = /^\/(?!\/)/.test(requestedNext) ? requestedNext : '/today'
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 已经登录的人不该停在登录页：账号管理在设置页 ACCOUNT 卡，这里只服务「未登录」。
  if (user && !user.isGuest) return <Navigate to="/today" replace />

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!email.trim() || !password) {
      setError('邮箱和密码都要填。')
      return
    }
    if (mode === 'register' && password.length < 8) {
      setError('密码至少 8 位。')
      return
    }
    if (mode === 'register' && !nickname.trim()) {
      setError('给自己起一个昵称。')
      return
    }
    setSubmitting(true)
    try {
      if (mode === 'login') {
        await login(email.trim(), password)
        show('欢迎回来', 'success')
      } else {
        await register(email.trim(), password, nickname.trim())
        show('账号已建好，游客记录也一起升上来了', 'success')
      }
      navigate(next, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="page login-page">
      <Link className="back-link" to="/">
        <IconChevronLeft /> 返回今日
      </Link>
      <PageHeader
        eyebrow="ACCOUNT"
        title={mode === 'login' ? '回到你的书桌。' : '把这张书桌留下来。'}
        description={
          user?.isGuest
            ? '你现在是游客，学习记录已经在本机后端。注册会把当前记录升级为账号，不会丢。'
            : '游客也能完整使用；登录只是为了让记录跟账号走。'
        }
      />

      <div className="login-grid">
        <section className="card login-card">
          <div className="login-tabs" role="tablist" aria-label="登录或注册">
            <button
              className={mode === 'login' ? 'active' : ''}
              onClick={() => { setMode('login'); setError(null) }}
              role="tab"
              aria-selected={mode === 'login'}
            >
              登录
            </button>
            <button
              className={mode === 'register' ? 'active' : ''}
              onClick={() => { setMode('register'); setError(null) }}
              role="tab"
              aria-selected={mode === 'register'}
            >
              注册
            </button>
          </div>

          <form onSubmit={submit} className="login-form">
            {mode === 'register' ? (
              <label>
                <span>昵称</span>
                <input
                  value={nickname}
                  onChange={(event) => setNickname(event.target.value)}
                  maxLength={20}
                  autoComplete="nickname"
                  placeholder="怎么称呼你"
                />
              </label>
            ) : null}
            <label>
              <span>邮箱</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                placeholder="you@example.com"
              />
            </label>
            <label>
              <span>密码</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'register' ? '至少 8 位' : '输入密码'}
              />
            </label>
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            <button className="btn btn-primary full-width" type="submit" disabled={submitting}>
              {submitting ? '处理中…' : mode === 'login' ? '登录' : '注册并保留记录'}
              <IconArrowRight />
            </button>
          </form>
        </section>

        <aside className="card guest-card">
          <div className="guest-icon"><IconUser /></div>
          <span className="eyebrow">GUEST MODE</span>
          <h2>也可以一直当游客。</h2>
          <p className="muted">
            游客数据存在本机后端，换浏览器或清空站点数据就会分开。想跨设备，就登录。
          </p>
          <ul className="guest-points">
            <li>不用邮箱，打开就能做题</li>
            <li>进度存在这台机器的数据库里</li>
            <li>哪天登录，当前进度直接并进账号</li>
          </ul>
          <Link className="text-link" to="/">
            继续以游客身份练习 <IconArrowRight />
          </Link>
        </aside>
      </div>
    </div>
  )
}
