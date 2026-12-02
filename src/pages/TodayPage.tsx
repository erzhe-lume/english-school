import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useCountUp, useRevealGroup } from '../lib/motion'
import { localTodayLabel } from '../lib/format'
import { readSetting, writeSetting } from '../lib/storage'
import { WeekChart } from '../components/Charts'
import { CardHead, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconCheck, IconNotebook, IconPaper } from '../components/Icons'

/** 首页的「起步三步」只看这三件事有没有做过，不记录更多状态。 */
const ONBOARDING_KEY = 'es:onboardingDismissed'

export function TodayPage() {
  const [onboardingOff, setOnboardingOff] = useState(() => readSetting(ONBOARDING_KEY) === '1')
  const { data, loading, error, reload } = useAsync(
    () => api.dashboard.get().then((result) => result.dashboard),
    [],
  )
  // 动效要在早返回之前挂上：hook 顺序必须稳定（见 AGENTS.md）。
  const pageRef = useRevealGroup<HTMLDivElement>()
  const dueCount = useCountUp(data?.dueWords)
  const newCount = useCountUp(data?.newWords)
  const todayCount = useCountUp(data?.todayWords)
  const streakCount = useCountUp(data?.streak)
  const notebookCount = useCountUp(data?.notebookCount)
  const learnedCount = useCountUp(data?.mastery.reduce((sum, value) => sum + value, 0))

  if (loading) return <LoadingBlock lines={7} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const availableWords = data.dueWords + data.newWords
  const unlimitedGoal = data.dailyGoal <= 0
  const progress = unlimitedGoal
    ? 0
    : Math.min(100, Math.round((data.todayWords / data.dailyGoal) * 100))
  const lastAttempt = data.lastAttempt
  // 今日配比：离考试越近，真题占比越高；再按 byType 指出当前最弱的一档。
  const daysLeft = data.exam ? data.exam.daysLeft : null
  const paperShare = daysLeft === null ? 40 : daysLeft <= 30 ? 70 : daysLeft <= 90 ? 50 : 40
  // 起步三步：设日期 → 选词书 → 做第一套真题。只给「还有没做过的一步」的人看，
  // 否则功能列表再全，新用户也不知道先点哪个。
  const steps = [
    { key: 'exam', label: '设好考试日期', note: '倒计时和今日配比都按它算', to: '/settings', done: Boolean(data.exam) },
    { key: 'book', label: '选一本词书', note: '决定每天先背哪一批词', to: '/words', done: Boolean(data.wordBook) },
    {
      key: 'paper',
      label: '做第一套真题',
      note: '从阅读一节开始，25 分钟能做完',
      to: '/papers?scope=reading',
      done: data.papers.finishedAttempts > 0 || Boolean(data.lastAttempt),
    },
  ]
  const showOnboarding = !onboardingOff && steps.some((step) => !step.done)
  const weakest = (data.papers.byType || [])
    .filter((item) => item.total >= 5)
    .sort((a, b) => a.accuracy - b.accuracy)[0]
  // 七根几乎为零的柱子看着像坏了：一条记录都没有时改成一句话
  const weekTotal = data.week.reduce((sum, point) => sum + point.words + point.questions, 0)

  return (
    <div className="page today-page" ref={pageRef}>
      <div className="reveal" data-reveal>
      <PageHeader
        eyebrow="TODAY"
        title="今天，读一页，记一个词。"
        description={`${localTodayLabel()} · 不用急着刷完，先把眼前这一段读懂。`}
      />
      </div>

      {showOnboarding ? (
        <section className="card onboarding-card reveal" data-reveal>
          <CardHead
            eyebrow="GET STARTED"
            aside={
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  writeSetting(ONBOARDING_KEY, '1')
                  setOnboardingOff(true)
                }}
              >
                先不看了
              </button>
            }
          />
          <h2>三步就能开始</h2>
          <ol className="onboarding-steps">
            {steps.map((step, index) => (
              <li key={step.key} className={step.done ? 'done' : undefined}>
                <span className="onboarding-index">{step.done ? <IconCheck /> : index + 1}</span>
                <div>
                  <strong>{step.label}</strong>
                  {/* 做完的那几步不用再解释一遍，没做的那一步才需要 */}
                  {step.done ? null : <small>{step.note}</small>}
                </div>
                <div className="onboarding-actions">
                  {/* 勾已经在左边了，再写一遍「已完成」是废话，手机上还会把链接挤到下一行 */}
                  <Link className="text-link" to={step.to}>
                    {step.done ? '去看看' : '现在做'} <IconArrowRight />
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {data.exam ? (
        <section
          data-reveal
          className={`exam-banner reveal${data.exam.daysLeft >= 0 && data.exam.daysLeft <= 30 ? ' urgent' : ''}${
            data.exam.daysLeft < 0 ? ' past' : ''
          }`}
        >
          <div>
            <span className="eyebrow">COUNTDOWN</span>
            <strong>
              {data.exam.daysLeft > 0
                ? `离考试还有 ${data.exam.daysLeft} 天`
                : data.exam.daysLeft === 0
                  ? '考试就是今天'
                  : '这次考试已经过去了'}
            </strong>
            <span className="muted small">
              {data.exam.date} ·{' '}
              {data.exam.daysLeft > 30
                ? '按周推进，别一口气刷完'
                : data.exam.daysLeft > 0
                  ? '最后一个月，稳住每天一套'
                  : data.exam.daysLeft === 0
                    ? '今天只做两件事：真题一套，早点睡'
                    : '把日期改成下一次考试，倒计时会重新开始'}
            </span>
          </div>
          <Link className="btn btn-ghost small" to="/me">
            改日期
          </Link>
        </section>
      ) : null}

      <section className="today-grid">
        <article className="card plan-card reveal" data-reveal>
          <CardHead
            eyebrow="DAILY PLAN"
            aside={<Tag tone="warm">{streakCount > 0 ? `连续 ${streakCount} 天` : '今天开始'}</Tag>}
          />
          <h2>今天的词</h2>
          <div className="plan-numbers">
            <div>
              <strong>{dueCount}</strong>
              <span>待复习</span>
            </div>
            <div className="plan-plus">+</div>
            <div>
              <strong>{newCount}</strong>
              <span>未学</span>
            </div>
            <div className="plan-total">
              <span>今日目标</span>
              <strong>{todayCount} / {unlimitedGoal ? '不限' : data.dailyGoal}</strong>
            </div>
          </div>
          {unlimitedGoal ? null : (
            <div className="progress-line" aria-label={`今日目标完成 ${progress}%`}>
              <span style={{ width: `${progress}%` }} />
            </div>
          )}
          <div className="plan-mix" aria-label="今日配比">
            <span className="plan-mix-item">单词 {100 - paperShare}%</span>
            <span className="plan-mix-item">真题 {paperShare}%</span>
            {weakest ? (
              <span className="plan-mix-weak">
                最弱一档：{weakest.label} {weakest.accuracy}%（{weakest.correct}/{weakest.total}）
              </span>
            ) : null}
          </div>
          <div className="button-row">
            <Link className="btn btn-primary" to="/words/session?deck=all&mode=spell">
              键盘拼写
              <IconArrowRight />
            </Link>
            <Link className="btn btn-ghost" to="/words/session?deck=all&mode=recall">
              认词
            </Link>
          </div>
          {/* 一张卡只留一句解释：怎么复习由下面的细则管，首屏不摊开 */}
          <p className="micro-note">
            {availableWords > 0
              ? `先复习到期的词，再学新词；拼写逐字母校验，错三次给一个提示。`
              : '今天没有到期的词，去真题里捡几个生词也好。'}
            {data.reviewQuota.deferred > 0
              ? ` 另有 ${data.reviewQuota.deferred} 个到期词排到明天。`
              : ''}
          </p>
          <p className="plan-meta">
            已掌握 {learnedCount} 词 · 生词本 {notebookCount} 词
          </p>
        </article>

        <div className="today-side reveal" data-reveal>
          <article className="card continue-card">
            <CardHead eyebrow="PAPER" aside={<IconPaper className="card-icon" />} />
            {lastAttempt ? (
              <>
                <h2>{lastAttempt.paperTitle}</h2>
                <p className="muted">
                  {lastAttempt.status === 'in_progress'
                    ? lastAttempt.scope === 'writing'
                      ? '一篇写作还没提交，接着写完。'
                      : lastAttempt.scope === 'translation'
                        ? '一段翻译还没提交，接着译完。'
                        : lastAttempt.scope === 'listening'
                          ? '一套听力还没做完，戴上耳机继续。'
                          : `已答 ${lastAttempt.answeredCount} / ${lastAttempt.questionCount} 题，接着往下。`
                    : '这套已经交卷，可以看结果或再练一次。'}
                </p>
                <div className="mini-progress">
                  <span
                    style={{
                      width: `${
                        lastAttempt.status === 'in_progress' && lastAttempt.questionCount
                          ? Math.round((lastAttempt.answeredCount / lastAttempt.questionCount) * 100)
                          : lastAttempt.totalCount
                            ? Math.round((lastAttempt.correctCount / lastAttempt.totalCount) * 100)
                            : 0
                      }%`,
                    }}
                  />
                </div>
                {lastAttempt.status === 'in_progress' ? (
                  <Link className="text-link" to={`/practice/${lastAttempt.id}`}>
                    继续作答 <IconArrowRight />
                  </Link>
                ) : (
                  <Link className="text-link" to={`/result/${lastAttempt.id}`}>
                    查看结果 <IconArrowRight />
                  </Link>
                )}
              </>
            ) : (
              <>
                <h2>从一套真题开始</h2>
                <p className="muted">
                  共 {data.library.total} 套四六级真题；阅读、听力、写作、翻译和整卷都能练。
                </p>
                <Link className="text-link" to="/papers">
                  选一套真题 <IconArrowRight />
                </Link>
              </>
            )}
          </article>

          {notebookCount > 0 ? (
            <article className="card notebook-hint-card">
              <CardHead eyebrow="NOTEBOOK" aside={<IconNotebook className="card-icon" />} />
              <h2>{notebookCount} 个生词</h2>
              <p className="muted">从真题解析里点关键词，它们会回到你的拼写队列。</p>
              <Link className="text-link" to="/notebook">
                打开生词本 <IconArrowRight />
              </Link>
            </article>
          ) : (
            /* 一个词都没有的时候别占一整张卡：留一行，够点进去就行 */
            <Link className="card notebook-empty" to="/notebook">
              <span className="notebook-empty-text">生词本还是空的</span>
              <small>在真题解析里点关键词，就会收进来</small>
              <IconArrowRight />
            </Link>
          )}
        </div>
      </section>

      <section className="card chart-card today-chart reveal" data-reveal>
        <CardHead
          eyebrow="LAST 7 DAYS"
          aside={
            <span className="muted small">
              连续 {data.streak} 天 · 真题 {data.papers.finishedAttempts} 套 · 生词 {notebookCount} 个
            </span>
          }
        />
        {weekTotal > 0 ? (
          <WeekChart data={data.week} />
        ) : (
          <p className="week-empty">这七天还没有记录 —— 今天读一页，这里就会亮起来。</p>
        )}
      </section>
    </div>
  )
}
