export type Accent = 'us' | 'uk'
const ACCENT_KEY = 'es:accent'

let voicesCache: SpeechSynthesisVoice[] = []

function loadVoices(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return []
  const voices = window.speechSynthesis.getVoices()
  if (voices.length) voicesCache = voices
  return voicesCache
}

if ('speechSynthesis' in window) {
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    voicesCache = window.speechSynthesis.getVoices()
  })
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

export function speechAvailable(): boolean {
  return 'speechSynthesis' in window
}

export function speak(text: string, accent: Accent = getAccent()): boolean {
  if (!speechAvailable() || !text.trim()) return false
  const synth = window.speechSynthesis
  synth.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  const voices = loadVoices()
  const langPrefix = accent === 'uk' ? 'en-GB' : 'en-US'
  const exact = voices.find((voice) => voice.lang === langPrefix)
  const fallback = voices.find((voice) => voice.lang.toLowerCase().startsWith('en'))
  if (exact || fallback) utterance.voice = exact || fallback || null
  utterance.lang = exact?.lang || fallback?.lang || langPrefix
  utterance.rate = 0.88
  utterance.pitch = 1
  synth.speak(utterance)
  return true
}
