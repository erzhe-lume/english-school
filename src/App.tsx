import { Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { TodayPage } from './pages/TodayPage'
import { WordsPage } from './pages/WordsPage'
import { WordSessionPage } from './pages/WordSessionPage'
import { NotebookPage } from './pages/NotebookPage'
import { PapersPage } from './pages/PapersPage'
import { PaperPage } from './pages/PaperPage'
import { PracticePage } from './pages/PracticePage'
import { ResultPage } from './pages/ResultPage'
import { StatsPage } from './pages/StatsPage'
import { LoginPage } from './pages/LoginPage'
import { SettingsPage } from './pages/SettingsPage'
import { MistakesPage } from './pages/MistakesPage'

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<TodayPage />} />
        <Route path="words" element={<WordsPage />} />
        <Route path="words/session" element={<WordSessionPage />} />
        <Route path="notebook" element={<NotebookPage />} />
        <Route path="papers" element={<PapersPage />} />
        <Route path="papers/:paperId" element={<PaperPage />} />
        <Route path="practice/:attemptId" element={<PracticePage />} />
        <Route path="result/:attemptId" element={<ResultPage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="mistakes" element={<MistakesPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
