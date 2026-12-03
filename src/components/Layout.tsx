import { useEffect, useLayoutEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import { ErrorBoundary } from './ErrorBoundary'
import { RouteTransition } from './RouteTransition'
import { watchDeviceMode } from '../lib/device'
import { readSetting, writeSetting } from '../lib/storage'
import { useToast } from '../toast'
import {
  IconBook,
  IconChart,
  IconFlame,
  IconHome,
  IconMoon,
  IconNotebook,
  IconPaper,
  IconSearch,
  IconSun,
  IconUser,
} from './Icons'

const NAV: Array<{ to: string; label: string; icon: typeof IconHome; end?: boolean }> = [
  { to: '/today', label: '今日', icon: IconHome },
  { to: '/papers', label: '真题', icon: IconPaper },
  { to: '/words', label: '单词', icon: IconBook },
  { to: '/dictionary', label: '词典', icon: IconSearch },
  { to: '/mistakes', label: '错题', icon: IconFlame },
  { to: '/notebook', label: '生词本', icon: IconNotebook },
  { to: '/stats', label: '统计', icon: IconChart },
  { to: '/me', label: '我的', icon: IconUser },
]

// 手机底部只有 7 格：词典留在单词页里作二级入口，其余七个一级页各占一格；
// 顺序按「先做真题，再背单词」排，桌面与手机同一套。
const MOBILE_NAV = NAV.filter((item) => item.to !== '/dictionary')

function ScrollToTop() {
  const { pathname } = useLocation()
  // useLayoutEffect：在浏览器绘制前一帧把滚动位置归零。换成 useEffect 会先按旧滚动位置
  // 画一帧、再跳回顶部，看起来就是「页面抖了一下」。
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [pathname])
  return null
}

export function Layout() {
  const { user, loading, bootError, refresh, logout } = useAuth()
  const { show } = useToast()
  const location = useLocation()
  const [retrying, setRetrying] = useState(false)
  const hasPracticeBar = location.pathname.startsWith('/practice/')
  const hasStudyPage = location.pathname.startsWith('/words/session')
  const [theme, setTheme] = useState<'day' | 'night'>(() =>
    readSetting('es:theme') === 'night' ? 'night' : 'day',
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    writeSetting('es:theme', theme)
  }, [theme])

  // 手机 / 平板 / 桌面三种形态挂到 <html data-device>，样式层按它分叉。
  useEffect(
    () =>
      watchDeviceMode((mode) => {
        document.documentElement.dataset.device = mode
      }),
    [],
  )

  const retry = async () => {
    setRetrying(true)
    try {
      await refresh()
    } catch {
      // The boot error screen stays visible with the original message.
    } finally {
      setRetrying(false)
    }
  }

  const handleLogout = async () => {
    try {
      await logout()
      show('已退出账号，回到游客模式', 'info')
      window.location.assign('/')
    } catch (error) {
      show(error instanceof Error ? error.message : '退出失败', 'error')
    }
  }

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="brand-seal large">过</div>
        <p className="eyebrow">THE LINE</p>
        <h1>正在铺开纸面</h1>
        <p className="muted">准备好今天的词和文章。</p>
      </div>
    )
  }

  if (bootError) {
    return (
      <div className="boot-screen">
        <div className="brand-seal large">过</div>
        <p className="eyebrow">OFFLINE</p>
        <h1>还没有连上后端</h1>
        <p className="muted boot-error">{bootError}</p>
        <p className="muted">
          在 <code>English/</code> 目录运行 <code>npm run dev</code>，前端在 5180，API 在 8787。
        </p>
        <div className="boot-actions">
          <button className="btn btn-primary" onClick={retry} disabled={retrying}>
            {retrying ? '重新连接中…' : '重新连接'}
          </button>
          <button className="btn btn-ghost" onClick={() => window.location.reload()}>
            刷新页面
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`app-shell${hasPracticeBar ? ' has-practice-bar' : ''}${hasStudyPage ? ' has-study-page' : ''}`}>
      <a className="skip-link" href="#main">
        跳到正文
      </a>
      <ScrollToTop />
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand" aria-label="过线首页">
            <span className="brand-seal">过</span>
            <span className="brand-copy">
              <strong>过线</strong>
              <small>THE LINE · 英语学习</small>
            </span>
          </Link>

          <nav className="desktop-nav" aria-label="主导航">
            {NAV.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="account-area">
            <button
              type="button"
              className="theme-toggle"
              onClick={() => setTheme((value) => (value === 'night' ? 'day' : 'night'))}
              aria-label={theme === 'night' ? '切换到日间模式' : '切换到夜间模式'}
              title={theme === 'night' ? '日间模式' : '夜间模式'}
              aria-pressed={theme === 'night'}
            >
              {theme === 'night' ? <IconSun /> : <IconMoon />}
            </button>
            {user?.isGuest ? (
              <Link className="account-chip" to="/login">
                <IconUser />
                <span>游客 · 登录</span>
              </Link>
            ) : (
              <div className="account-chip signed-in">
                <IconUser />
                <span>{user?.nickname}</span>
                <button className="link-button" onClick={handleLogout}>
                  退出
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main id="main" className="site-main">
        {/* 按路径重挂载：崩在这一屏不该影响下一屏。 */}
        <ErrorBoundary key={location.pathname}>
          <RouteTransition>
            <Outlet />
          </RouteTransition>
        </ErrorBoundary>
      </main>

      <footer className="site-footer">
        <span>过线 · The Line</span>
        <span>读一页，记一个词。</span>
      </footer>

      <nav className="mobile-nav" aria-label="移动端导航">
        {MOBILE_NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => `mobile-nav-link${isActive ? ' active' : ''}`}
          >
            <Icon />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
