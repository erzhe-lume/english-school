import { wordAudioUrl } from './word-audio'

export { wordAudioUrl, wordSlug } from './word-audio'

export type Accent = 'us' | 'uk'
const ACCENT_KEY = 'es:accent'

/**
 * 手机上没有发音，通常是三种原因之一：
 * 1. iOS Safari 的语音合成要「用户手势 + 语音会话已解锁」，首屏没解锁就会永久静音；
 * 2. Android 的 getVoices() 在 voiceschanged 之前返回空数组，第一次点击拿不到英文声音；
 * 3. 部分手机根本没装英文语音包，speak() 不报错但不出声。
 * 所以这里做三件事：首屏解锁、语音表预加载 + 空表重试、开始播放的确认。
 */
export type SpeakResult = 'started' | 'silent' | 'unsupported'

const EN_US = 'en-US'
const EN_GB = 'en-GB'
/** 本地合成迟迟没有 onstart，就认为这台设备发不出声（500ms 足够覆盖首句预热）。 */
const START_TIMEOUT_MS = 500

let voicesCache: SpeechSynthesisVoice[] = []
let unlocked = false
/** primeSpeech 只做一次：预热是「把引擎拉起来」，重复做只会多念一句听不见的空话。 */
let primed = false

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
  return window.speechSynthesis
}

export function speechAvailable(): boolean {
  return synth() !== null
}

function refreshVoices(): SpeechSynthesisVoice[] {
  const engine = synth()
  if (!engine) return []
  const voices = engine.getVoices()
  if (voices.length) voicesCache = voices
  return voicesCache.length ? voicesCache : voices
}

function pickVoice(accent: Accent): SpeechSynthesisVoice | null {
  const voices = refreshVoices()
  if (!voices.length) return null
  const want = accent === 'uk' ? EN_GB : EN_US
  const other = accent === 'uk' ? EN_US : EN_GB
  const exact = voices.find((voice) => voice.lang.replace('_', '-') === want)
  if (exact) return exact
  const sibling = voices.find((voice) => voice.lang.replace('_', '-') === other)
  if (sibling) return sibling
  return voices.find((voice) => voice.lang.toLowerCase().startsWith('en')) ?? null
}

/**
 * 空念一句把系统语音服务拉起来（音量 0，听不见）。
 * 页面已经在出声时不插队 —— 那说明引擎本来就是热的。
 */
function warmEngine(accent: Accent): void {
  const engine = synth()
  if (!engine) return
  if (engine.speaking || engine.pending) return
  try {
    // 空串在部分 iOS 版本上会被忽略，用一个句点更稳
    const warm = new SpeechSynthesisUtterance('.')
    warm.volume = 0
    warm.lang = accent === 'uk' ? EN_GB : EN_US
    engine.speak(warm)
  } catch {
    // 某些浏览器不给空 utterance，忽略；真正的 speak 仍会尝试。
  }
}

/** 首次触摸时播一个空串，把 iOS 的语音会话解锁（不解锁时后续 speak 全部静音）。 */
function unlockOnce(): void {
  if (!synth() || unlocked) return
  unlocked = true
  warmEngine(getAccent())
}

/**
 * 预热合成引擎：在「页面上有例句可听」的地方挂载后调一次。
 *
 * 实测（Chrome + 系统英文音色，同页连念四句）：第一句 242ms 才出声，后面三句 68–73ms。
 * 那 ~170ms 是语音服务被拉起的一次性开销，跟句子长短无关。提前空念一句把它付掉，
 * 用户点「听例句」时就只剩 ~70ms 的合成延迟。
 *
 * 幂等；不会打断正在播放的句子。
 */
export function primeSpeech(accent: Accent = getAccent()): void {
  if (primed) return
  primed = true
  warmEngine(accent)
}

if (typeof window !== 'undefined') {
  const engine = synth()
  if (engine) {
    refreshVoices()
    engine.addEventListener?.('voiceschanged', () => {
      refreshVoices()
    })
    // Android 的语音表可能晚于首次点击才就绪，这里再补一次
    window.setTimeout(() => refreshVoices(), 1200)
    const unlock = () => unlockOnce()
    window.addEventListener('pointerdown', unlock, { once: true, passive: true })
    window.addEventListener('touchend', unlock, { once: true, passive: true })
    window.addEventListener('keydown', unlock, { once: true })
  }
}

export function stopSpeaking(): void {
  synth()?.cancel()
}

export function getAccent(): Accent {
  try {
    return localStorage.getItem(ACCENT_KEY) === 'uk' ? 'uk' : 'us'
  } catch {
    return 'us'
  }
}

export function setAccent(accent: Accent): void {
  try {
    localStorage.setItem(ACCENT_KEY, accent)
  } catch {
    // Local storage may be unavailable; the next speak call falls back to US.
  }
}

/**
 * 用系统语音合成读一段文本。解析成 'started' 只代表「设备开始播了」，
 * 硬件静音键仍然可能让它没有声音，这一点代码无法感知。
 */
export function speak(text: string, accent: Accent = getAccent()): Promise<SpeakResult> {
  const engine = synth()
  if (!engine || !text.trim()) return Promise.resolve('unsupported')
  unlockOnce()

  return new Promise<SpeakResult>((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text)
    const voice = pickVoice(accent)
    if (voice) {
      // 少数 WebView 返回的 voice 对象不合法，赋值会抛错；真抛了也不能让整个朗读卡死
      try {
        utterance.voice = voice
        utterance.lang = voice.lang
      } catch {
        utterance.lang = accent === 'uk' ? EN_GB : EN_US
      }
    } else {
      // 没有英文声音时，把 lang 交给系统默认音色去念，总比不出声好
      utterance.lang = accent === 'uk' ? EN_GB : EN_US
    }
    utterance.rate = 0.88
    utterance.pitch = 1
    utterance.volume = 1

    let settled = false
    let started = false
    const finish = (result: SpeakResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      utterance.onstart = null
      utterance.onerror = null
      resolve(result)
    }
    const timer = window.setTimeout(() => {
      if (!started) finish('silent')
    }, START_TIMEOUT_MS)

    utterance.onstart = () => {
      started = true
      finish('started')
    }
    utterance.onerror = () => finish(started ? 'started' : 'silent')

    const start = () => {
      try {
        engine.speak(utterance)
      } catch {
        finish('silent')
      }
    }

    // 切过后台再回来，iOS/Chrome 都可能停在 paused，先恢复再播
    if (engine.paused) engine.resume()

    // iOS 上「cancel 之后同一帧 speak」会把这句话吞掉；只有真的在播时才取消，并让出一帧
    if (engine.speaking || engine.pending) {
      engine.cancel()
      window.setTimeout(start, 60)
    } else {
      start()
    }
  })
}

/**
 * 播预生成的单词录音。这是手机上的主路：不依赖设备语音包，任何浏览器都能放。
 *
 * 延迟的三个来源，逐一消掉：
 * 1. 每次点击都 `createElement('audio')` + `load()` —— 等于重新走一次网络；
 * 2. 等 `canplaythrough` 才播 —— 那要整段缓冲完，小文件也要多等几十到几百毫秒；
 * 3. 首次播放前没有预取 —— 点下去才开始拉文件。
 * 所以：同一个地址复用同一个 Audio 元素、直接 `play()`（浏览器会边下边播）、
 * 并在卡片出现时用 `prefetchWordAudio` 把当前词与后两个词先拉进缓存。
 */
const audioPool = new Map<string, HTMLAudioElement>()
/** 204（没有录音）的地址记在这里，下次直接走系统合成，不再白等一次失败。 */
const unavailable = new Set<string>()

function audioFor(url: string): HTMLAudioElement {
  let audio = audioPool.get(url)
  if (!audio) {
    audio = document.createElement('audio')
    audio.preload = 'auto'
    audio.src = url
    audioPool.set(url, audio)
  }
  return audio
}

/** 预取当前词（和后两个词）的录音；重复调用只会在未加载时触发一次 load。 */
export function prefetchWordAudio(word: string): void {
  if (typeof document === 'undefined') return
  const url = wordAudioUrl(word)
  if (!url || unavailable.has(url)) return
  const audio = audioFor(url)
  if (audio.readyState === 0) audio.load()
}

export async function playRecordedWord(word: string): Promise<boolean> {
  if (typeof document === 'undefined') return false
  const url = wordAudioUrl(word)
  if (!url || unavailable.has(url)) return false
  const audio = audioFor(url)
  try {
    // 连点两次时从头播，而不是「已经在播就不响」
    audio.currentTime = 0
  } catch {
    // 还没加载到可定位的时长，直接从当前位置播
  }
  try {
    await audio.play()
    return true
  } catch {
    // 自动播放策略拦了，或者文件真的坏了 —— 交给系统合成兜
    return false
  }
}

/**
 * 朗读一个词：优先预生成录音（任何设备都能放），没有再退回系统合成。
 * 英音模式下反过来 —— 设备若有 en-GB 音色，比统一的录音更像英音。
 * 返回是否真的响了，供界面决定要不要提示。
 */
export async function speakOrPlay(word: string, accent: Accent = getAccent()): Promise<boolean> {
  const text = word.trim()
  if (!text) return false
  // 句子（含空格）没有预生成录音，直接交给系统合成 —— 省掉一次必然落空的请求，
  // 「听例句」也就不会先卡 100ms 再出声。
  if (/\s/.test(text)) {
    const spoken = await speak(text, accent)
    if (spoken === 'started') return true
    return playRecordedWord(text)
  }
  if (accent === 'uk') {
    const local = await speak(text, accent)
    if (local === 'started') return true
    return playRecordedWord(text)
  }
  const recorded = await playRecordedWord(text)
  if (recorded) return true
  const local = await speak(text, accent)
  return local === 'started'
}
