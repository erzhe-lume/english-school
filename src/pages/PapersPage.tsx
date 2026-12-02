import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useAsync } from '../lib/useAsync'
import { useRevealGroup } from '../lib/motion'
import { formatDate, levelLabel } from '../lib/format'
import { readSetting, writeSetting } from '../lib/storage'
import type { Scope, SectionType } from '../../shared/types'
import { CardHead, ErrorState, LoadingBlock, PageHeader } from '../components/ui'
import { IconArrowRight, IconPaper } from '../components/Icons'

type PaperView = 'card' | 'row'

/** 卷面视图：卡片看细节，行视图扫全局。选择记在本地，下次进来不用重挑。 */
function initialView(): PaperView {
  return readSetting('es:papersView') === 'row' ? 'row' : 'card'
}

const TYPE_LABELS: Record<SectionType, string> = {
  listening: '听力',
  cloze: '选词填空',
  matching: '长篇阅读',
  reading: '仔细阅读',
  writing: '写作',
  translation: '翻译',
}

const SCOPE_META: Record<Scope, { label: string; eyebrow: string; description: string; hint: string }> = {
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
  const initialScope: Scope = ['reading', 'listening', 'writing', 'translation', 'full'].includes(
    initial || '',
  )
    ? (initial as Scope)
    : 'reading'
  const [scope, setScope] = useState<Scope>(initialScope)
  const [year, setYear] = useState<string>('all')
  const [level, setLevel] = useState<string>('all')
  // 说明在手机上默认只留一句；点「怎么用」才展开细节（桌面/平板始终全展开）。
  const [noteOpen, setNoteOpen] = useState(false)
  const [view, setView] = useState<PaperView>(initialView)
  const [page, setPage] = useState(Math.max(1, Number(params.get('page') || 1) || 1))
  // 组卷视图：128 行摊平看不出「这套缺听力」；按场次收成一个单元才看得见。
  const groupMode = params.get('view') === 'groups'
  const groupState = useAsync(
    () => (groupMode ? api.papers.groups(level === 'cet4' || level === 'cet6' ? level : 'all') : Promise.resolve(null)),
    [groupMode, level],
  )
  const panelRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRevealGroup<HTMLDivElement>()
  const { data, loading, error, reload } = useAsync(() => api.papers.list(scope), [scope])
  const historyState = useAsync(() => api.attempts.history(), [])
  // 「继续上次」只认没交卷的：交了的进结果页，占着首页只会挡路。当前分类里的优先。
  const resumeItems = useMemo(
    () => (historyState.data?.items || []).filter((item) => item.status === 'in_progress'),
    [historyState.data],
  )
  const resume = resumeItems.find((item) => item.scope === scope) ?? resumeItems[0]

  function chooseView(next: PaperView) {
    setView(next)
    writeSetting('es:papersView', next)
  }

  const years = useMemo(
    () => [...new Set((data?.items || []).map((paper) => paper.title.slice(0, 4)))].sort().reverse(),
    [data],
  )
  const levels = useMemo(() => [...new Set((data?.items || []).map((paper) => paper.level))].sort(), [data])
  const items = useMemo(
    () =>
      (data?.items || []).filter(
        (paper) =>
          (year === 'all' || paper.title.startsWith(year)) && (level === 'all' || paper.level === level),
      ),
    [data, year, level],
  )
  // 分页：一次只渲染一页，128 套全量塞进 DOM 会让这页高到 3 万多像素。
  const PAGE_SIZE = 12
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const pageOffset = (currentPage - 1) * PAGE_SIZE
  const visible = items.slice(pageOffset, pageOffset + PAGE_SIZE)

  function goPage(next: number) {
    const target = Math.min(Math.max(1, next), pageCount)
    setPage(target)
    setParams({ scope, page: String(target) }, { replace: true })
    panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  // 换分类或换筛选条件都回到第一页；首次进入不算「变化」，
  // 否则 ?page=3 这种深链会在挂载那一帧被冲回第 1 页。
  const filterKey = `${scope}|${year}|${level}`
  const filterRef = useRef(filterKey)
  useEffect(() => {
    if (filterRef.current === filterKey) return
    filterRef.current = filterKey
    setPage(1)
    setParams({ scope }, { replace: true })
  }, [filterKey, scope, setParams])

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

  // 「继续上次」是另一条请求：等它和题库一起回来再画整页。
  // 否则先画筛选条、后插一张 resume 卡，手机上这一下会把下面顶下去 ~110px（CLS 0.13）。
  if (loading || historyState.loading) return <LoadingBlock lines={5} />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  return (
    <div className="page papers-page" ref={pageRef}>
      <PageHeader
        eyebrow={scopeCounts.total ? `PAPERS · ${scopeCounts.from}—${scopeCounts.to}` : 'PAPERS'}
        title="真题，慢慢读。"
        description={`${scopeCounts.from} 至 ${scopeCounts.to} 年四六级真题，本分类共 ${scopeCounts.total} 套（六级 ${scopeCounts.cet6} / 四级 ${scopeCounts.cet4}）。按阅读、听力、写作、翻译或整卷进入。`}
      />

      <div className={`paper-note${noteOpen ? ' is-open' : ''}`}>
        <IconPaper />
        <p>
          <span className="paper-note-lead">{meta.description}</span>
          <span className="paper-note-more">
            阅读里的单词可以点查、加入生词本；每个模块都能手写批注。
          </span>
        </p>
        <button
          type="button"
          className="paper-note-toggle"
          aria-expanded={noteOpen}
          onClick={() => setNoteOpen((open) => !open)}
        >
          {noteOpen ? '收起' : '怎么用'}
        </button>
      </div>

      {resume ? (
        <section className="card resume-card reveal" data-reveal>
          <div className="resume-body">
            <div className="resume-text">
              <span className="resume-eyebrow">CONTINUE · {SCOPE_META[resume.scope].label}</span>
              <h2>{resume.paperTitle}</h2>
              <p className="resume-meta">
                做到第 {resume.submittedSections} / {resume.sectionCount} 节 · 上次打开 
                {formatDate(resume.startedAt)}
                {resume.scope === scope ? '' : '（在别的分类里）'}
              </p>
            </div>
            <Link className="btn btn-primary" to={`/practice/${resume.id}`}>
              继续作答 <IconArrowRight />
            </Link>
          </div>
        </section>
      ) : null}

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
      </div>

      <div className="papers-filter">
        {levels.length > 1 ? (
          <div className="filter-group" role="group" aria-label="按级别筛选">
            <span className="filter-label">级别</span>
            <button
              className={`filter-chip${level === 'all' ? ' active' : ''}`}
              aria-pressed={level === 'all'}
              onClick={() => setLevel('all')}
            >
              全部
            </button>
            {levels.map((item) => (
              <button
                key={item}
                className={`filter-chip${level === item ? ' active' : ''}`}
                aria-pressed={level === item}
                onClick={() => setLevel(item)}
              >
                {levelLabel(item)}
              </button>
            ))}
          </div>
        ) : null}
        <div className="filter-group" role="group" aria-label="按年份筛选">
          <span className="filter-label">年份</span>
          <button
            className={`filter-chip${year === 'all' ? ' active' : ''}`}
            aria-pressed={year === 'all'}
            onClick={() => setYear('all')}
          >
            全部
          </button>
          {years.map((item) => (
            <button
              key={item}
              className={`filter-chip${year === item ? ' active' : ''}`}
              aria-pressed={year === item}
              onClick={() => setYear(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`filter-chip${groupMode ? ' active' : ''}`}
          aria-pressed={groupMode}
          onClick={() =>
            setParams(
              groupMode ? { scope } : { scope, view: 'groups' },
              { replace: true },
            )
          }
        >
          按组卷
        </button>
        <div className="view-switch" role="group" aria-label="列表视图">
          <button
            className={`view-switch-btn${view === 'card' ? ' active' : ''}`}
            aria-pressed={view === 'card'}
            onClick={() => chooseView('card')}
          >
            卡片
          </button>
          <button
            className={`view-switch-btn${view === 'row' ? ' active' : ''}`}
            aria-pressed={view === 'row'}
            onClick={() => chooseView('row')}
          >
            行视图
          </button>
        </div>
      </div>

      <div
        id="papers-panel"
        ref={panelRef}
        role="tabpanel"
        aria-labelledby={`scope-tab-${scope}`}
        tabIndex={-1}
        className="papers-panel"
      >
        {groupMode ? (
          <section className="group-board reveal" aria-label="按组卷查看" data-reveal>
            <p className="group-board-note">
              共 {groupState.data?.total ?? 0} 套，其中 {groupState.data?.complete ?? 0} 套七种题型齐全。
              「残组」是只收进了部分题型的场次，练之前先看它缺什么。
            </p>
            <ul className="group-list">
              {(groupState.data?.groups ?? []).map((group) => (
                <li key={group.key} className={`group-card${group.complete ? '' : ' is-partial'}`}>
                  <div className="group-main">
                    <span className="group-badge">{group.level === 'cet4' ? '四级' : '六级'}</span>
                    <strong>
                      {group.year} 年 {group.month} 月 · 第 {group.setNo} 套
                    </strong>
                    <span className="group-meta">
                      {group.sections} 节 · {group.questions} 题
                    </span>
                  </div>
                  <div className="group-types">
                    {group.types.map((type) => (
                      <span className="group-type" key={type}>
                        {TYPE_LABELS[type] ?? type}
                      </span>
                    ))}
                    {group.complete ? null : <span className="group-missing">缺题型</span>}
                  </div>
                  <Link className="text-link" to={`/papers/${encodeURIComponent(group.paperIds[0])}`}>
                    打开
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : items.length === 0 ? (
          <div className="state-panel empty-state">
            <span className="eyebrow">NO PAPERS</span>
            <h2>这个分类暂时没有内容。</h2>
            <p>换一个分类或年份看看。</p>
          </div>
        ) : view === 'row' ? (
          <section className="paper-rows reveal" aria-label={`${meta.label}真题列表`} data-reveal>
            {visible.map((paper, index) => {
              const last = paper.lastAttempt
              const subjective = scope === 'writing' || scope === 'translation'
              const submitted = last?.submittedSections ?? 0
              const score = last
                ? last.status === 'in_progress'
                  ? `${submitted}/${paper.sectionCount} 节`
                  : subjective
                    ? '已提交'
                    : `${last.correctCount}/${last.totalCount}`
                : '未做过'
              return (
                <article className={`paper-row${last ? ' has-attempt' : ''}`} key={paper.id}>
                  <span className="paper-row-index" aria-hidden="true">
                    {String(pageOffset + index + 1).padStart(2, '0')}
                  </span>
                  <div className="paper-row-main">
                    <span className="paper-row-line">
                      <span className="paper-row-level">{levelLabel(paper.level)}</span>
                      <span className="paper-row-title">{paper.title}</span>
                    </span>
                    <span className="paper-row-meta">
                      {paper.sectionCount} 节 · {subjective ? '主观题' : `${paper.questionCount} 题`} ·{' '}
                      {paper.durationMin} 分钟
                      {scope === 'listening' ? (paper.hasAudio ? ' · 含音频' : ' · 无音频') : ''}
                    </span>
                  </div>
                  <span className={`paper-row-stat${last ? ' has-value' : ''}`} title="上次成绩">
                    {score}
                    {last ? <small>{formatDate(last.startedAt)}</small> : null}
                  </span>
                  <span className="paper-row-actions">
                    <Link className="btn btn-ghost small" to={`/papers/${paper.id}?scope=${scope}`}>
                      {last?.status === 'in_progress'
                        ? '继续'
                        : last?.status === 'finished'
                          ? subjective
                            ? '回看'
                            : '再练'
                          : `开始${meta.label}`}
                    </Link>
                    {last?.status === 'finished' ? (
                      <Link className="btn btn-ghost small" to={`/result/${last.id}`}>
                        结果
                      </Link>
                    ) : null}
                  </span>
                </article>
              )
            })}
          </section>
        ) : (
          <section className="paper-grid reveal" data-reveal>
            {visible.map((paper, index) => {
              const last = paper.lastAttempt
              const submitted = last?.submittedSections ?? 0
              const progress = last ? Math.round((submitted / Math.max(1, paper.sectionCount)) * 100) : 0
              const subjective = scope === 'writing' || scope === 'translation'
              return (
                <article className="paper-card" key={paper.id}>
                  <div className="paper-stamp" aria-hidden="true">
                    <span>{paper.title.slice(0, 4)}</span>
                    <strong>{String(pageOffset + index + 1).padStart(2, '0')}</strong>
                    <span>{paper.title.slice(5, 7)}月</span>
                  </div>
                  <div className="paper-card-body">
                    <CardHead
                      eyebrow={
                        <>
                          {levelLabel(paper.level)} · {meta.eyebrow}
                        </>
                      }
                      aside={
                        <span className="paper-actions">
                          {scope === 'listening' ? (
                            <span className="paper-time">{paper.hasAudio ? '含音频' : '无音频'}</span>
                          ) : null}
                          <Link className="btn btn-primary small" to={`/papers/${paper.id}?scope=${scope}`}>
                            {last?.status === 'in_progress'
                              ? '继续'
                              : last?.status === 'finished'
                                ? subjective
                                  ? '回看'
                                  : '再练'
                                : meta.label}
                            <IconArrowRight />
                          </Link>
                          {last?.status === 'finished' ? (
                            <Link className="btn btn-ghost small" to={`/result/${last.id}`}>
                              看结果
                            </Link>
                          ) : null}
                        </span>
                      }
                    />
                    <h2>{paper.title}</h2>
                    <p className="muted">{paper.sourceNote}</p>
                    <div className="paper-facts">
                      <div className="paper-fact">
                        <span className="paper-fact-label">篇幅</span>
                        <span className="paper-fact-value">{paper.sectionCount} 节</span>
                      </div>
                      <div className="paper-fact">
                        <span className="paper-fact-label">题量</span>
                        <span className="paper-fact-value">
                          {subjective ? '主观题' : `${paper.questionCount} 题`}
                        </span>
                      </div>
                      <div className="paper-fact">
                        <span className="paper-fact-label">时长</span>
                        <span className="paper-fact-value">{paper.durationMin} 分钟</span>
                      </div>
                      <div className="paper-fact">
                        <span className="paper-fact-label">上次</span>
                        <span className="paper-fact-value">
                          {last ? (
                            last.status === 'in_progress' ? (
                              `${submitted}/${paper.sectionCount} 节`
                            ) : subjective ? (
                              '已提交'
                            ) : (
                              `${last.correctCount}/${last.totalCount}`
                            )
                          ) : (
                            <em>未做过</em>
                          )}
                        </span>
                      </div>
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
                  </div>
                </article>
              )
            })}
          </section>
        )}
        {!groupMode && items.length > PAGE_SIZE ? (
          <nav className="papers-pager" aria-label="真题分页">
            <button
              className="btn btn-ghost small"
              onClick={() => goPage(currentPage - 1)}
              disabled={currentPage <= 1}
            >
              上一页
            </button>
            <span className="papers-pager-range">
              第 {currentPage} / {pageCount} 页 · {pageOffset + 1}–
              {Math.min(pageOffset + PAGE_SIZE, items.length)} / 共 {items.length} 套
            </span>
            <button
              className="btn btn-ghost small"
              onClick={() => goPage(currentPage + 1)}
              disabled={currentPage >= pageCount}
            >
              下一页
            </button>
          </nav>
        ) : null}
      </div>
    </div>
  )
}
