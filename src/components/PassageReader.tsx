import type { ReactNode } from 'react'
import type { ParagraphPair } from '../../shared/types'

const WORD_SPLIT = /([A-Za-z][A-Za-z'’]*)/g
const WORD_ONLY = /^[A-Za-z][A-Za-z'’]*$/

export function sentenceAround(text: string, word: string): string {
  const lower = text.toLowerCase()
  const index = lower.indexOf(word.toLowerCase())
  if (index < 0) return text.slice(0, 500).trim()
  const before = text.slice(0, index)
  const start = Math.max(
    before.lastIndexOf('.') + 1,
    before.lastIndexOf('!') + 1,
    before.lastIndexOf('?') + 1,
  )
  const after = text.slice(index + word.length)
  const endings = ['.', '!', '?']
    .map((mark) => after.indexOf(mark))
    .filter((position) => position >= 0)
  const end =
    endings.length > 0
      ? index + word.length + Math.min(...endings) + 1
      : text.length
  return text.slice(start, Math.min(end, start + 500)).trim()
}

export function WordTokens({
  text,
  context = text,
  activeWord = '',
  onWordClick,
  keyPrefix = 'word',
}: {
  text: string
  context?: string
  activeWord?: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  keyPrefix?: string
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
            key={`${keyPrefix}-${index}`}
            onClick={() => onWordClick(part, sentenceAround(context, part), context)}
            title="查词并加入生词本"
          >
            {part}
          </button>
        )
      })}
    </>
  )
}

export function PassageText({
  paragraphs,
  showTranslation,
  activeWord,
  onWordClick,
  onSelection,
}: {
  paragraphs: ParagraphPair[]
  showTranslation: boolean
  activeWord: string
  onWordClick: (word: string, sentence: string, paragraph: string) => void
  onSelection?: () => void
}) {
  const renderParagraph = (paragraph: ParagraphPair, paragraphIndex: number) => {
    const sentences = paragraph.sentences || []
    if (!sentences.length) {
      return (
        <WordTokens
          text={paragraph.en}
          context={paragraph.en}
          activeWord={activeWord}
          onWordClick={onWordClick}
          keyPrefix={String(paragraphIndex)}
        />
      )
    }
    const nodes: ReactNode[] = []
    let cursor = 0
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index]
      const at = paragraph.en.indexOf(sentence.en, cursor)
      if (at < 0) {
        return (
          <WordTokens
            text={paragraph.en}
            context={paragraph.en}
            activeWord={activeWord}
            onWordClick={onWordClick}
            keyPrefix={String(paragraphIndex)}
          />
        )
      }
      if (at > cursor) {
        nodes.push(<span key={`gap-${index}`}>{paragraph.en.slice(cursor, at)}</span>)
      }
      nodes.push(
        <span
          className="sentence-segment"
          data-sentence-en={sentence.en}
          data-sentence-zh={sentence.zh || undefined}
          key={`sentence-${index}`}
        >
          <WordTokens
            text={sentence.en}
            context={sentence.en}
            activeWord={activeWord}
            onWordClick={onWordClick}
            keyPrefix={`${paragraphIndex}-${index}`}
          />
        </span>,
      )
      cursor = at + sentence.en.length
    }
    if (cursor < paragraph.en.length) {
      nodes.push(<span key="tail">{paragraph.en.slice(cursor)}</span>)
    }
    return nodes
  }

  return (
    <div className="passage-text" onMouseUp={onSelection}>
      {paragraphs.map((paragraph, paragraphIndex) => (
        <div
          className="paragraph-pair"
          key={paragraphIndex}
          data-paragraph-zh={paragraph.zh || undefined}
        >
          <p>{renderParagraph(paragraph, paragraphIndex)}</p>
          {showTranslation && paragraph.zh ? (
            <div className="paragraph-translation">
              <span className="zh-mark">中</span>
              <p>{paragraph.zh}</p>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}
