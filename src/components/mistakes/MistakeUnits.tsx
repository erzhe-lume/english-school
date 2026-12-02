import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { MistakeUnit, MistakeUnitQuestion } from '../../../shared/types'
import { IconArrowRight, IconCheck, IconChevronLeft, IconStar } from '../Icons'
import { api } from '../../api'
import { Tag } from '../ui'

const TYPE_LABELS: Record<string, string> = {
  reading: '仔细阅读',
  cloze: '选词填空',
  matching: '长篇阅读',
  listening: '听力',
  writing: '写作',
  translation: '翻译',
}

/**
 * 错题册：一个小节 = 一个可复习单元。
 * 听力的单元是「一份音频 + 这条音频上的错题」，阅读的单元是「一篇原文 + 这篇上的错题」。
 * 这样一屏能装下「上次这套听力错了哪几道」，而不是十条互不相干的记录。
 */
export function MistakeUnits({ units, onRefresh }: { units: MistakeUnit[]; onRefresh?: () => void }) {
  return (
    <div className="unit-list">
      {units.map((unit) => (
        <UnitCard unit={unit} onRefresh={onRefresh} key={unit.sectionId} />
      ))}
    </div>
  )
}

function UnitCard({ unit, onRefresh }: { unit: MistakeUnit; onRefresh?: () => void }) {
  const [openPassage, setOpenPassage] = useState(unit.passage.length < 420)
  const [marking, setMarking] = useState(false)
  const [marked, setMarked] = useState(false)
  const label = unit.sectionTitle || TYPE_LABELS[unit.sectionType] || unit.sectionType
  const paragraphs = unit.paragraphs.filter((pair) => (pair.en || '').trim())

  return (
    <section className="card unit-card">
      <header className="unit-head">
        <div className="unit-head-main">
          <p className="unit-source">
            {unit.paperTitle} · {label}
            {unit.passageTitle ? ` · ${unit.passageTitle}` : ''}
          </p>
          <h2>
            {unit.total} 道错题
            <span className="unit-split">
              待订正 {unit.todo}
              {unit.mastered ? ` · 已掌握 ${unit.mastered}` : ''}
            </span>
          </h2>
        </div>
        <div className="unit-head-actions">
          <button
            className="btn btn-ghost small"
            type="button"
            disabled={marking || marked || unit.todo === 0}
            onClick={async () => {
              setMarking(true)
              try {
                await api.mistakes.markUnit(unit.sectionId)
                setMarked(true)
                onRefresh?.()
              } finally {
                setMarking(false)
              }
            }}
          >
            <IconCheck />{' '}
            {marked ? '已整篇掌握' : marking ? '标记中…' : `整篇标为已掌握（${unit.todo}）`}
          </button>
          <Link className="btn small" to={`/mistakes/drill?section=${encodeURIComponent(unit.sectionId)}`}>
            整篇重做 <IconArrowRight />
          </Link>
        </div>
      </header>

      {unit.audioUrl ? (
        <div className="unit-audio">
          <span className="unit-audio-label">这一节的听力</span>
          <audio controls preload="none" src={unit.audioUrl} />
        </div>
      ) : null}

      {paragraphs.length || unit.passage ? (
        <div className="unit-passage">
          <button
            type="button"
            className="unit-passage-toggle"
            onClick={() => setOpenPassage((value) => !value)}
            aria-expanded={openPassage}
          >
            <IconChevronLeft className={openPassage ? '' : 'rotated'} />
            {openPassage ? '收起原文' : `展开原文${unit.passageTitle ? `（${unit.passageTitle}）` : ''}`}
          </button>
          {openPassage ? (
            <div className="unit-passage-body">
              {paragraphs.length
                ? paragraphs.map((pair, index) => (
                    <p key={`${unit.sectionId}-p${index}`} className="unit-paragraph">
                      {pair.en}
                    </p>
                  ))
                : unit.passage.split(/\n{2,}/).map((text, index) => (
                    <p key={`${unit.sectionId}-t${index}`} className="unit-paragraph">
                      {text}
                    </p>
                  ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <ol className="unit-questions">
        {unit.questions.map((question) => (
          <QuestionRow question={question} key={question.questionId} />
        ))}
      </ol>
    </section>
  )
}

/**
 * 一道错题 + 自己的笔记与收藏。
 * 笔记在失焦时保存（输入过程不打扰），收藏是乐观更新：先变色再发请求，失败回滚。
 */
function QuestionRow({ question }: { question: MistakeUnitQuestion }) {
  const [note, setNote] = useState(question.note)
  const [savedNote, setSavedNote] = useState(question.note)
  const [saving, setSaving] = useState(false)
  const [favorited, setFavorited] = useState(question.favorited)
  // 备注是「偶尔写一句」的东西：默认收成一行，点开才出现输入框。
  const [editing, setEditing] = useState(false)

  const dirty = note.trim() !== savedNote.trim()
  const hasNote = Boolean(savedNote.trim())

  async function saveNote() {
    if (!dirty || saving) return
    setSaving(true)
    try {
      const result = await api.mistakes.note(question.questionId, note.trim())
      setSavedNote(result.note)
    } finally {
      setSaving(false)
    }
  }

  async function toggleFavorite() {
    const next = !favorited
    setFavorited(next)
    try {
      await api.mistakes.favorite(question.questionId, next)
    } catch {
      setFavorited(!next)
    }
  }

  return (
    <li className="unit-question">
      <span className="unit-question-no">{question.no}</span>
      <span className="unit-question-main">
        <span className="unit-question-stem">{question.stem || '（题干以音频为准）'}</span>
        <span className="unit-question-meta">
          <span>你选 {question.selected ?? '—'}</span>
          <span>答案 {question.correctAnswer}</span>
          {question.mastered ? <Tag tone="warm">已掌握</Tag> : null}
          {question.retryCount ? <span>订正 {question.retryCount} 次</span> : null}
        </span>
        <span className="unit-question-note">
          <button
            type="button"
            className={`unit-star${favorited ? ' is-on' : ''}`}
            onClick={toggleFavorite}
            aria-pressed={favorited}
            title={favorited ? '取消收藏' : '收藏这道题'}
          >
            <IconStar />
          </button>
          {editing || hasNote ? (
            <input
              className="unit-note-input"
              value={note}
              maxLength={500}
              autoFocus={editing && !hasNote}
              placeholder="写一句提醒自己的话，比如「not until 倒装没看出来」"
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => {
                void saveNote()
                setEditing(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void saveNote()
                  event.currentTarget.blur()
                }
                if (event.key === 'Escape') {
                  setNote(savedNote)
                  event.currentTarget.blur()
                }
              }}
            />
          ) : (
            <button type="button" className="unit-note-add" onClick={() => setEditing(true)}>
              写备注
            </button>
          )}
          <span className="unit-note-state">
            {saving ? '保存中…' : dirty ? '未保存' : ''}
          </span>
        </span>
      </span>
    </li>
  )
}
