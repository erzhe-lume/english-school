/**
 * 单词录音的文件名规则（纯函数，不碰 window，方便单测）。
 *
 * 三个地方共用同一套 slug：`scripts/build-word-audio.ps1` 生成文件、`server/index.ts`
 * 的 `/api/words/audio/:file` 找文件、前端拼地址。改动这里必须同步另外两处，
 * 否则「录音明明生成了却放不出来」。
 */
export function wordSlug(word: string): string {
  return word.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')
}

/** 预生成的单词录音地址；短语（up to date / dispose of）没有录音，返回空串交给系统合成。 */
export function wordAudioUrl(word: string): string {
  const raw = word.trim()
  if (!/^[A-Za-z][A-Za-z'’-]*$/.test(raw)) return ''
  const slug = wordSlug(raw)
  return slug && slug !== '_' ? `/api/words/audio/${encodeURIComponent(slug)}` : ''
}
