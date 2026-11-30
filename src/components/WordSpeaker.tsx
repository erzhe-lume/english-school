import { useState } from 'react'
import { speakOrPlay } from '../lib/speech'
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
   * 主路是预生成的单词录音（data/audio/words），任何浏览器都放得出来；
   * 录音缺失时才退回系统语音合成。两条路都不通才提示。
   */
  const play = async (event: React.MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    if (speaking) return
    setSpeaking(true)

    const ok = await speakOrPlay(word)
    if (ok) {
      window.setTimeout(() => setSpeaking(false), 900)
      return
    }
    setSpeaking(false)
    show('这个单词没有录音，设备也没有可用的英文语音包。', 'error')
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
