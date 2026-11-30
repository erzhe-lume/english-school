import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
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
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const DrillPage = lazy(() => import('./pages/DrillPage').then((mod) => ({ default: mod.DrillPage })))
const DictionaryPage = lazy(() => import('./pages/DictionaryPage').then((m) => ({ default: m.DictionaryPage })))
const MistakesPage = lazy(() => import('./pages/MistakesPage').then((m) => ({ default: m.MistakesPage })))
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))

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

export function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<TodayPage />} />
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
          <Route path="settings" element={<SettingsPage />} />
          <Route path="mistakes" element={<MistakesPage />} />
          <Route path="mistakes/drill" element={<DrillPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
