import { useState } from 'react'
import { playWordAudio, speak, speechAvailable } from '../lib/speech'
import { useToast } from '../toast'
import { IconSpeaker } from './Icons'

export function WordSpeaker({
  word,
  className = '',
  size = 'normal',
}: {
  word: string
  className?: string
  size?: 'normal' | 'small'
}) {
  const { show } = useToast()
  const [speaking, setSpeaking] = useState(false)

  /**
   * 顺序：系统语音 → 失败（没语音包 / 不 onstart）再走词典音频兜底。
   * 两者都失败才提示，否则手机上会出现「点了没反应也不报错」。
   */
  const play = async (event: React.MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    if (speaking) return
    setSpeaking(true)

    const local = speechAvailable() ? await speak(word) : 'unsupported'
    if (local === 'started') {
      window.setTimeout(() => setSpeaking(false), 900)
      return
    }

    const remote = await playWordAudio(word)
    setSpeaking(false)
    if (remote) return
    show(
      local === 'silent'
        ? '这台设备没能出声：检查一下静音键，或在系统设置里装一个英文语音包。'
        : '当前浏览器没有语音合成，也没能取到联网发音。',
      'error',
    )
  }

  return (
    <button
      type="button"
      className={`speaker-button ${size} ${speaking ? 'speaking' : ''} ${className}`}
      onClick={(event) => {
        void play(event)
      }}
      aria-label={`朗读 ${word}`}
      title="朗读"
    >
      <IconSpeaker />
    </button>
  )
}
