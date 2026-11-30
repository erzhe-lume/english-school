import { useState } from 'react'
import {
  READING_SCALES,
  readReadingScale,
  saveReadingScale,
  type ReadingScale,
} from '../../lib/readingScale'

/**
 * 阅读字号三档开关。放在答题页工具栏里，只影响正文 / 中文对照 / 查词释义
 * （它们引用 --fs-passage / --fs-zh / --fs-def），不动界面文字。
 */
export function ReadingScaleControl() {
  const [scale, setScale] = useState<ReadingScale>(readReadingScale)

  const choose = (value: ReadingScale) => {
    setScale(value)
    saveReadingScale(value)
  }

  return (
    <div className="reading-scale" role="group" aria-label="阅读字号">
      {READING_SCALES.map((item) => (
        <button
          key={item.value}
          type="button"
          className={`reading-scale-btn${scale === item.value ? ' active' : ''}`}
          aria-pressed={scale === item.value}
          title={item.title}
          onClick={() => choose(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
