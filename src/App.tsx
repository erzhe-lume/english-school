import { Component, lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { SwUpdatePrompt } from './components/SwUpdatePrompt'
import { TodayPage } from './pages/TodayPage'

// 首屏只留「今日」，其余路由按需加载：作答页带着 PenCanvas、阅读器与五个题型工作区，
// 一次性塞进首包会让第一次打开白等几百 KB。每个 chunk 在对应的路由首次进入时拉取。
const WordsPage = lazy(() => import('./pages/WordsPage').then((m) => ({ default: m.WordsPage })))
const WordSessionPage = lazy(() => import('./pages/WordSessionPage').then((m) => ({ default: m.WordSessionPage })))
const WordBookPage = lazy(() => import('./pages/WordBookPage').then((m) => ({ default: m.WordBookPage })))
const NotebookPage = lazy(() => import('./pages/NotebookPage').then((m) => ({ default: m.NotebookPage })))
const PapersPage = lazy(() => import('./pages/PapersPage').then((m) => ({ default: m.PapersPage })))
const PaperPage = lazy(() => import('./pages/PaperPage').then((m) => ({ default: m.PaperPage })))
const PracticePage = lazy(() => import('./pages/PracticePage').then((m) => ({ default: m.PracticePage })))
const ResultPage = lazy(() => import('./pages/ResultPage').then((m) => ({ default: m.ResultPage })))
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })))
const MePage = lazy(() => import('./pages/MePage').then((m) => ({ default: m.MePage })))
const DrillPage = lazy(() => import('./pages/DrillPage').then((mod) => ({ default: mod.DrillPage })))
const DictionaryPage = lazy(() => import('./pages/DictionaryPage').then((m) => ({ default: m.DictionaryPage })))
const MistakesPage = lazy(() => import('./pages/MistakesPage').then((m) => ({ default: m.MistakesPage })))
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })))

/**
 * 懒加载 chunk 还没到时的占位。
 *
 * 原来这里是一整块骨架屏 —— 每次第一次进页面都会「骨架 → 真内容」闪一下，还会把页脚
 * 顶上去再落下来。现在只留一条顶部进度条，高度撑住 60vh，视觉上就是「这一页正在打开」。
 */
function RouteFallback() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-loading-bar" aria-hidden="true" />
      <span className="route-loading-text">正在打开这一页…</span>
    </div>
  )
}

/**
 * 根路径固定回开始页。
 *
 * 更早的版本是「只拦一次」：点过「开始使用」就写 `es:entered`，之后打开站点直接进今日。
 * 现在改成每次都先看到开始页 —— 用户原话「我想让你打开就是这个欢迎页」。
 * 于是「今日」整体挪到 `/today`：侧栏第一项、开始页主按钮、登录成功后的落点都指向它。
 */
/**
 * 根级兜底。
 *
 * 之前 `/welcome`、`/login` 在 `<Layout>` 之外，懒加载 chunk 拉不下来（换版后旧 chunk 被删、
 * 断网、CDN 抖一下）时整站直接白屏 —— 用户看不到任何东西，也点不动。
 * 这里至少把「刷新重试」摆到脸上。
 */
class RootErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    // 页面已经炸了，日志里留一条，别指望用户复述。
    console.error('页面渲染失败：', error)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="route-loading" role="alert">
        <p className="route-loading-text">这一页没能打开。</p>
        <p className="muted" style={{ fontSize: 'var(--sz-12)', maxWidth: '36em', textAlign: 'center' }}>
          多半是版本刚更新、本地缓存还是旧的。刷新一次就能好；反复出现请把控制台截图发给作者。
        </p>
        <div style={{ display: 'flex', gap: 12 }}>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            刷新重试
          </button>
          <a className="btn btn-ghost" href="/welcome">
            回到开始页
          </a>
        </div>
      </div>
    )
  }
}

export function App() {
  return (
    <RootErrorBoundary>
      {/* 换版提示挂在路由外面：它跟当前在哪一页无关，换页也不该把它卸载重挂。 */}
      <SwUpdatePrompt />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="welcome" element={<LandingPage />} />
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/welcome" replace />} />
            <Route path="today" element={<TodayPage />} />
            <Route path="words" element={<WordsPage />} />
            <Route path="words/session" element={<WordSessionPage />} />
            <Route path="words/books/:bookId" element={<WordBookPage />} />
            <Route path="dictionary" element={<DictionaryPage />} />
            <Route path="notebook" element={<NotebookPage />} />
            <Route path="papers" element={<PapersPage />} />
            <Route path="papers/:paperId" element={<PaperPage />} />
            <Route path="practice/:attemptId" element={<PracticePage />} />
            <Route path="result/:attemptId" element={<ResultPage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="me" element={<MePage />} />
            <Route path="settings" element={<Navigate to="/me" replace />} />
            <Route path="mistakes" element={<MistakesPage />} />
            <Route path="mistakes/drill" element={<DrillPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </RootErrorBoundary>
  )
}
