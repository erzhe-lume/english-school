import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { SwUpdatePrompt } from './components/SwUpdatePrompt'
import { hasEnteredApp } from './lib/landing'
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
 * 首次打开先进开始页。
 *
 * 只拦一次：点过「开始使用」（或登录过）就写 `es:entered`，之后打开站点直接进今日。
 * 想再看一遍开始页，点侧栏的品牌名即可（它链到 /welcome）。
 */
function StartGate() {
  return hasEnteredApp() ? <TodayPage /> : <Navigate to="/welcome" replace />
}

export function App() {
  return (
    <>
      {/* 换版提示挂在路由外面：它跟当前在哪一页无关，换页也不该把它卸载重挂。 */}
      <SwUpdatePrompt />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="welcome" element={<LandingPage />} />
          <Route element={<Layout />}>
            <Route index element={<StartGate />} />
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
    </>
  )
}
