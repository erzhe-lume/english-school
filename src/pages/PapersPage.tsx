import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { formatDate, levelLabel } from '../lib/format'
import type { Scope } from '../../shared/types'
import { CardHead, ErrorState, LoadingBlock, PageHeader, Tag } from '../components/ui'
import { IconArrowRight, IconClock, IconPaper } from '../components/Icons'

const SCOPE_META: Record<
  Scope,
  { label: string; eyebrow: string; description: string; hint: string }
> = {
  reading: {
    label: '阅读',
    eyebrow: 'READING',
    description: '选词填空、长篇阅读、仔细阅读。逐节提交，每个模块都能批注。',
    hint: '每套 40 分钟',
  },
  listening: {
    label: '听力',
    eyebrow: 'LISTENING',
    description: '25 道听力题，配原始音频。开始后先播放录音，再逐题作答。',
    hint: '有音频的套卷',
  },
  writing: {
    label: '写作',
    eyebrow: 'WRITING',
    description: '历年写作题，带计时与草稿保存。写完对照开头句与提示自评。',
    hint: '30 分钟 / 篇',
  },
  translation: {
    label: '翻译',
    eyebrow: 'TRANSLATION',
    description: '历年汉译英段落，带计时与草稿保存；有参考译文的会一并给出。',
    hint: '30 分钟 / 段',
  },
  full: {
    label: '整卷',
    eyebrow: 'FULL PAPER',
    description: '从写作、听力、阅读到翻译，按一套完整试卷计时练习。',
    hint: '130 分钟',
  },
}

export function PapersPage() {
  const [params, setParams] = useSearchParams()
  const initial = params.get('scope')
  const initialScope: Scope = ['reading', 'listening', 'writing', 'translation', 'full'].includes(initial || '')
    ? (initial as Scope)
    : 'reading'
  const [scope, setScope] = useState<Scope>(initialScope)
  const [year, setYear] = useState<string>('all')
  const [level, setLevel] = useState<string>('all')
  const { data, loading, error, reload } = useAsync(() => api.papers.list(scope), [scope])

  const years = useMemo(
    () => [...new Set((data?.items || []).map((paper) => paper.title.slice(0, 4)))].sort().reverse(),
    [data],
  )
  const levels = useMemo(
    () => [...new Set((data?.items || []).map((paper) => paper.level))].sort(),
    [data],
  )
  const items = useMemo(
    () =>
      (data?.items || []).filter(
        (paper) =>
          (year === 'all' || paper.title.startsWith(year)) &&
          (level === 'all' || paper.level === level),
      ),
    [data, year, level],
  )
  const meta = SCOPE_META[scope]
  const scopeCounts = useMemo(() => {
    const list = data?.items || []
    const years = list.map((paper) => paper.title.slice(0, 4)).sort()
    return {
      total: list.length,
      cet6: list.filter((paper) => paper.level === 'cet6').length,
      cet4: list.filter((paper) => paper.level === 'cet4').length,
      from: years[0] ?? '',
      to: years[years.length - 1] ?? '',
    }
  }, [data])

  if (loading) return <LoadingBlock lines={5} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  return (
    <div className="page papers-page">
      <PageHeader
        eyebrow={scopeCounts.total ? `PAPERS · ${scopeCounts.from}—${scopeCounts.to}` : 'PAPERS'}
        title="真题，慢慢读。"
        description={`${scopeCounts.from} 至 ${scopeCounts.to} 年四六级真题，本分类共 ${scopeCounts.total} 套（六级 ${scopeCounts.cet6} / 四级 ${scopeCounts.cet4}）。按阅读、听力、写作、翻译或整卷进入。`}
        actions={<Tag tone="warm">本地真题 · 个人练习</Tag>}
      />

      <div className="paper-note">
        <IconPaper />
        <p>
          {meta.description}
          阅读里的单词可以点查、加入生词本；每个模块都能手写批注。
        </p>
      </div>

      <div className="category-bar">
        <div className="category-tabs" role="tablist" aria-label="真题分类">
          {(Object.keys(SCOPE_META) as Scope[]).map((item) => (
            <button
              key={item}
              id={`scope-tab-${item}`}
              role="tab"
              aria-selected={scope === item}
              aria-controls="papers-panel"
              className={`category-tab${scope === item ? ' active' : ''}`}
              onClick={() => {
                setScope(item)
                setYear('all')
                setParams({ scope: item }, { replace: true })
              }}
            >
              <span>{SCOPE_META[item].label}</span>
              <small>{SCOPE_META[item].hint}</small>
            </button>
          ))}
        </div>
        {levels.length > 1 ? (
          <label className="year-select">
            <span className="sr-only">按级别筛选</span>
            <select value={level} onChange={(event) => setLevel(event.target.value)}>
              <option value="all">全部级别</option>
              {levels.map((item) => (
                <option key={item} value={item}>{levelLabel(item)}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="year-select">
          <span className="sr-only">按年份筛选</span>
          <select value={year} onChange={(event) => setYear(event.target.value)}>
            <option value="all">全部年份</option>
            {years.map((item) => (
              <option key={item} value={item}>{item} 年</option>
            ))}
          </select>
        </label>
      </div>

      <div
        id="papers-panel"
        role="tabpanel"
        aria-labelledby={`scope-tab-${scope}`}
        tabIndex={-1}
        className="papers-panel"
      >
        {items.length === 0 ? (
          <div className="state-panel empty-state">
            <span className="eyebrow">NO PAPERS</span>
            <h2>这个分类暂时没有内容。</h2>
            <p>换一个分类或年份看看。</p>
          </div>
        ) : (
          <section className="paper-grid">
            {items.map((paper, index) => {
              const last = paper.lastAttempt
              const submitted = last?.submittedSections ?? 0
              const progress = last
                ? Math.round((submitted / Math.max(1, paper.sectionCount)) * 100)
                : 0
              const subjective = scope === 'writing' || scope === 'translation'
              return (
                <article className="paper-card" key={paper.id}>
                  <div className="paper-stamp" aria-hidden="true">
                    <span>{paper.title.slice(0, 4)}</span>
                    <strong>{String(index + 1).padStart(2, '0')}</strong>
                    <span>{paper.title.slice(5, 7)}月</span>
                  </div>
                  <div className="paper-card-body">
                    <CardHead
                      eyebrow={<>{levelLabel(paper.level)} · {meta.eyebrow}</>}
                      aside={<span className="paper-time"><IconClock /> {paper.durationMin} 分钟</span>}
                    />
                    <h2>{paper.title}</h2>
                    <p className="muted">{paper.sourceNote}</p>
                    <div className="paper-meta">
                      <span>{paper.sectionCount} 节</span>
                      <span>{subjective ? '主观题' : `${paper.questionCount} 题`}</span>
                      <span>{meta.label}</span>
                      {scope === 'listening' ? <span>{paper.hasAudio ? '含音频' : '无音频'}</span> : null}
                    </div>
                    {last ? (
                      <div className="attempt-strip">
                        <div className="mini-progress">
                          <span style={{ width: `${progress}%` }} />
                        </div>
                        <div className="attempt-strip-copy">
                          <span>
                            {last.status === 'in_progress'
                              ? `已完成 ${submitted} / ${paper.sectionCount} 节`
                              : subjective
                                ? '已提交，可回看'
                                : `上次 ${last.correctCount} / ${last.totalCount} 题`}
                          </span>
                          <small>{formatDate(last.startedAt)}</small>
                        </div>
                      </div>
                    ) : null}
                    <div className="button-row">
                      <Link className="btn btn-primary" to={`/papers/${paper.id}?scope=${scope}`}>
                        {last?.status === 'in_progress'
                          ? '查看并继续'
                          : last?.status === 'finished'
                            ? subjective
                              ? '回看 / 重写'
                              : '再练一次'
                            : `开始${meta.label}`}
                        <IconArrowRight />
                      </Link>
                      {last?.status === 'finished' ? (
                        <Link className="btn btn-ghost" to={`/result/${last.id}`}>
                          看结果
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}
