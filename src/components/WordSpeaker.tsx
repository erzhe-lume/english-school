import { useState } from 'react'
import { speak, speechAvailable } from '../lib/speech'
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

  const play = (event: React.MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    if (!speechAvailable()) {
      show('当前浏览器没有可用的语音合成', 'error')
      return
    }
    const ok = speak(word)
    if (!ok) {
      show('英文发音暂时不可用', 'error')
      return
    }
    setSpeaking(true)
    window.setTimeout(() => setSpeaking(false), 900)
  }

  return (
    <button
      type="button"
      className={`speaker-button ${size} ${speaking ? 'speaking' : ''} ${className}`}
      onClick={play}
      aria-label={`朗读 ${word}`}
      title="朗读"
    >
      <IconSpeaker />
    </button>
  )
}
