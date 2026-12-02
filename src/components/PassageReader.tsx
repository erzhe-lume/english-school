import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { ParagraphPair } from '../../shared/types'

const WORD_SPLIT = /([A-Za-z][A-Za-z'’]*)/g
const WORD_ONLY = /^[A-Za-z][A-Za-z'’]*$/

/**
 * 取出包含这个词的那一句，作为生词本里的「原句」。
 * 先按整词匹配找位置（否则 the 会命中 theory、assess 会命中 assessment），
 * 整词找不到再退回子串匹配，最后按 500 字符截断防止整段无标点时撑爆卡片。
 */
export function sentenceAround(text: string, word: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const whole = new RegExp(`\\b${escaped}\\b`, 'i').exec(text)
  const index = whole ? whole.index : text.toLowerCase().indexOf(word.toLowerCase())
  if (index < 0) return text.slice(0, 500).trim()
  const before = text.slice(0, index)
  const start = Math.max(
    before.lastIndexOf('.') + 1,
    before.lastIndexOf('!') + 1,
    before.lastIndexOf('?') + 1,
  )
  const after = text.slice(index + word.length)
  const endings = ['.', '!', '?'].map((mark) => after.indexOf(mark)).filter((position) => position >= 0)
  const end = endings.length > 0 ? index + word.length + Math.min(...endings) + 1 : text.length
  const sentence = text.slice(start, Math.min(end, start + 500)).trim()
  return sentence.length >= 480 ? `${sentence.slice(0, 478)}…` : sentence
}

export function WordTokens({
  text,
  context = text,
  activeWord = '',
  onWordClick,
  keyPrefix = 'word',
  stopPropagation = false,
}: {
  text: string
  context?: string
  activeWord?: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  keyPrefix?: string
  /** 选项/按钮内部用：点词只查词，不要把点击冒泡成「选中这个选项」。 */
  stopPropagation?: boolean
}) {
  return (
    <>
      {text.split(WORD_SPLIT).map((part, index) => {
        if (!part) return null
        if (!WORD_ONLY.test(part)) return <span key={`${keyPrefix}-${index}`}>{part}</span>
        const active = activeWord && part.toLowerCase() === activeWord.toLowerCase()
        return (
          <button
            type="button"
            className={`word-token${active ? ' active' : ''}`}
            data-word={part.toLowerCase()}
            key={`${keyPrefix}-${index}`}
            onClick={(event) => {
              if (stopPropagation) event.stopPropagation()
              onWordClick(part, sentenceAround(context, part), context)
            }}
            title="查词并加入生词本"
          >
            {part}
          </button>
        )
      })}
    </>
  )
}

/**
 * 正文渲染的唯一入口：仔细阅读、选词填空、长篇匹配三节共用。
 *
 * 以前三个组件各写一遍「段落 → 句切分 → 逐词 token → 中文下贴」，
 * 于是字号、下划线、空状态、可点范围全都在三处各自漂移。
 * 统一到这里之后，插空（选词填空的 26–35）用 `renderSegment` 注入，
 * 段落标号（长篇的 A–O）用 `renderParagraphStart` 注入，
 * 逐句对照（选词的句子列表）用 `translationLayout="paired"` 切换。
 */
export function PassageBody({
  paragraphs,
  showTranslation,
  activeWord,
  onWordClick,
  onSelection,
  className,
  paragraphClassName,
  textClassName,
  copyClassName,
  renderParagraphStart,
  renderSegment,
  onSentenceClick,
  translationLayout = 'below',
}: {
  paragraphs: ParagraphPair[]
  showTranslation: boolean
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSelection?: () => void
  /** 点某一句：把英文与中文交给页面（阅读类三个小节共用）。 */
  onSentenceClick?: (sentence: { en: string; zh: string }) => void
  className: string
  paragraphClassName?: string
  textClassName?: string
  copyClassName?: string
  renderParagraphStart?: (paragraph: ParagraphPair, index: number) => ReactNode
  renderSegment?: (text: string, keyPrefix: string) => ReactNode
  translationLayout?: 'below' | 'paired'
}) {
  // 高亮不走 React：点一个词如果让 1257 个节点重渲染，手机上就是一次 190ms 的卡顿。
  // 这里把「哪一个词是当前词」交给一次 DOM 切换（正文里每个词都带 data-word）。
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    for (const node of root.querySelectorAll<HTMLElement>('.word-token.active')) {
      node.classList.remove('active')
    }
    const key = activeWord.trim().toLowerCase()
    if (!key) return
    for (const node of root.querySelectorAll<HTMLElement>('.word-token')) {
      if (node.dataset.word === key) node.classList.add('active')
    }
  }, [activeWord, showTranslation])

  const tokens = useCallback(
    (text: string, keyPrefix: string) =>
      renderSegment ? (
        renderSegment(text, keyPrefix)
      ) : (
        <WordTokens text={text} context={text} onWordClick={onWordClick} keyPrefix={keyPrefix} />
      ),
    [renderSegment, onWordClick],
  )

  const sentenceSpans = useCallback(
    (paragraph: ParagraphPair, paragraphIndex: number) => {
    const sentences = paragraph.sentences || []
    const fallback = <>{tokens(paragraph.en, String(paragraphIndex))}</>
    if (!sentences.length) return fallback
    const nodes: ReactNode[] = []
    let cursor = 0
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index]
      const at = paragraph.en.indexOf(sentence.en, cursor)
      // 句子切分对不上原文时整段退回逐词渲染，不拼出半截句子。
      if (at < 0) return fallback
      if (at > cursor) {
        nodes.push(<span key={`gap-${index}`}>{paragraph.en.slice(cursor, at)}</span>)
      }
      nodes.push(
        <span
          className={`sentence-segment${onSentenceClick ? ' clickable' : ''}`}
          data-sentence-en={sentence.en}
          data-sentence-zh={sentence.zh || undefined}
          key={`sentence-${index}`}
          role={onSentenceClick ? 'button' : undefined}
          tabIndex={onSentenceClick ? 0 : undefined}
          onClick={
            onSentenceClick
              ? (event) => {
                  // 点词优先：查词时不要同时弹句译卡
                  if ((event.target as HTMLElement).closest('.word-token')) return
                  onSentenceClick({ en: sentence.en, zh: sentence.zh || '' })
                }
              : undefined
          }
          onKeyDown={
            onSentenceClick
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSentenceClick({ en: sentence.en, zh: sentence.zh || '' })
                  }
                }
              : undefined
          }
        >
          {tokens(sentence.en, `${paragraphIndex}-${index}`)}
        </span>,
      )
      cursor = at + sentence.en.length
    }
    if (cursor < paragraph.en.length) {
      nodes.push(<span key="tail">{paragraph.en.slice(cursor)}</span>)
    }
      return <>{nodes}</>
    },
    [tokens, onSentenceClick],
  )

  const translationBlock = useCallback(
    (paragraph: ParagraphPair) => {
    if (!showTranslation) return null
    if (paragraph.zh) {
      return (
        <div className="paragraph-translation">
          <span className="zh-mark">中</span>
          <p>{paragraph.zh}</p>
          {paragraph.zhSource ? (
            <span className="zh-source">{paragraph.zhSource === 'llm' ? 'AI 译' : '机器译'}</span>
          ) : null}
        </div>
      )
    }
    // 只有句子级中文时，逐句贴出来 —— 不能因为缺整段译文就一句都不给。
    const sentenceZh = (paragraph.sentences || [])
      .map((sentence) => (sentence.zh || '').trim())
      .filter(Boolean)
    if (!sentenceZh.length) return null
    return (
      <div className="paragraph-translation sentence-level">
        <span className="zh-mark">句</span>
        <p>{sentenceZh.join(' ')}</p>
      </div>
      )
    },
    [showTranslation],
  )

  // 正文节点只在「段落 / 译文开关 / 回调换了」时重建：点选项、切题、词高亮都不再碰这棵树。
  // 依赖里没有 activeWord —— 高亮由上面的 effect 直接改 DOM。
  const rendered = useMemo(
    () =>
      paragraphs.map((paragraph, paragraphIndex) => {
        const pairs = paragraph.sentences || []
        const paired = translationLayout === 'paired' && showTranslation && pairs.length > 0
        const body = paired ? (
          <div className="cloze-sentence-list">
            {pairs.map((sentence, sentenceIndex) => (
              <div className="cloze-sentence-pair" key={sentenceIndex}>
                <p
                  className={`cloze-sentence-en${onSentenceClick ? ' clickable' : ''}`}
                  data-sentence-en={sentence.en}
                  data-sentence-zh={sentence.zh || undefined}
                  role={onSentenceClick ? 'button' : undefined}
                  tabIndex={onSentenceClick ? 0 : undefined}
                  onClick={
                    onSentenceClick
                      ? (event) => {
                          if ((event.target as HTMLElement).closest('.word-token')) return
                          onSentenceClick({ en: sentence.en, zh: sentence.zh || '' })
                        }
                      : undefined
                  }
                  onKeyDown={
                    onSentenceClick
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onSentenceClick({ en: sentence.en, zh: sentence.zh || '' })
                          }
                        }
                      : undefined
                  }
                >
                  {tokens(sentence.en, `${paragraphIndex}-${sentenceIndex}`)}
                </p>
                <p className="cloze-sentence-zh">
                  {sentence.zh}
                  {(() => {
                    const source = sentence.zhSource || paragraph.zhSource
                    if (!source) return null
                    return <span className="zh-source">{source === 'llm' ? 'AI 译' : '机器译'}</span>
                  })()}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <>
            <p className={textClassName} data-paragraph-zh={paragraph.zh || undefined}>
              {sentenceSpans(paragraph, paragraphIndex)}
            </p>
            {translationBlock(paragraph)}
          </>
        )
        const label = renderParagraphStart?.(paragraph, paragraphIndex)
        return (
          <div className={paragraphClassName} key={paragraphIndex}>
            {label}
            {copyClassName ? <div className={copyClassName}>{body}</div> : body}
          </div>
        )
      }),
    [
      paragraphs,
      showTranslation,
      translationLayout,
      onSentenceClick,
      renderParagraphStart,
      sentenceSpans,
      translationBlock,
      tokens,
      paragraphClassName,
      textClassName,
      copyClassName,
    ],
  )

  return (
    <div className={className} onMouseUp={onSelection} ref={rootRef}>
      {rendered}
    </div>
  )
}

/** 正文在作答、查词、切题时都不该重渲染，所以整棵子树按 memo 处理。 */
export const PassageText = memo(function PassageText({
  paragraphs,
  showTranslation,
  activeWord,
  onWordClick,
  onSelection,
  onSentenceClick,
}: {
  paragraphs: ParagraphPair[]
  showTranslation: boolean
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSelection?: () => void
  onSentenceClick?: (sentence: { en: string; zh: string }) => void
}) {
  return (
    <PassageBody
      paragraphs={paragraphs}
      showTranslation={showTranslation}
      activeWord={activeWord}
      onWordClick={onWordClick}
      onSelection={onSelection}
      onSentenceClick={onSentenceClick}
      className="passage-text"
      paragraphClassName="paragraph-pair"
    />
  )
})
