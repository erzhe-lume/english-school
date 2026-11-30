import { readSetting, writeSetting } from './storage'

/**
 * 阅读字号三档。
 *
 * 为什么做：正文、中文对照、查词释义以前是三个写死的 px 值（16.5 / 12.5 / 12），
 * 而且越「辅助」的越小。近视的学生做题时反复扫视的恰恰是对照与释义。
 * 现在这三处都引用 --fs-passage / --fs-zh / --fs-def，这里只负责往
 * <html data-reading="…"> 上写档位，CSS 里换一组变量值即可。
 */
export type ReadingScale = 'sm' | 'md' | 'lg'

export const READING_SCALES: Array<{ value: ReadingScale; label: string; title: string }> = [
  { value: 'sm', label: 'A-', title: '正文 17px，中文对照 14px' },
  { value: 'md', label: 'A', title: '正文 19px，中文对照 15px' },
  { value: 'lg', label: 'A+', title: '正文 21px，中文对照 16.5px' },
]

const KEY = 'es:readingScale'
const DEFAULT_SCALE: ReadingScale = 'sm'

function isScale(value: string | null): value is ReadingScale {
  return value === 'sm' || value === 'md' || value === 'lg'
}

export function readReadingScale(): ReadingScale {
  const stored = readSetting(KEY)
  return isScale(stored) ? stored : DEFAULT_SCALE
}

/** 把档位写到 <html> 上；main.tsx 在首次渲染前调一次，避免刷新时字号跳一下。 */
export function applyReadingScale(scale: ReadingScale): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.reading = scale
}

export function saveReadingScale(scale: ReadingScale): void {
  writeSetting(KEY, scale)
  applyReadingScale(scale)
}
