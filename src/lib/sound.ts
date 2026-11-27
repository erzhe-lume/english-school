let audioContext: AudioContext | null = null

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioContext) audioContext = new Ctor()
  if (audioContext.state === 'suspended') {
    void audioContext.resume()
  }
  return audioContext
}

function envelope(gain: GainNode, now: number, attack: number, decay: number, volume: number) {
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), now + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay)
}

function noiseBurst(ctx: AudioContext, now: number, volume: number) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.022))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let index = 0; index < length; index += 1) {
    data[index] = (Math.random() * 2 - 1) * (1 - index / length)
  }
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'highpass'
  filter.frequency.value = 1100
  const gain = ctx.createGain()
  envelope(gain, now, 0.002, 0.03, volume)
  source.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  source.start(now)
  source.stop(now + 0.04)
}

function tone(
  ctx: AudioContext,
  now: number,
  frequency: number,
  type: OscillatorType,
  duration: number,
  volume: number,
  endFrequency?: number,
) {
  const oscillator = ctx.createOscillator()
  oscillator.type = type
  oscillator.frequency.setValueAtTime(frequency, now)
  if (endFrequency) {
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, now + duration)
  }
  const gain = ctx.createGain()
  envelope(gain, now, 0.003, duration, volume)
  oscillator.connect(gain)
  gain.connect(ctx.destination)
  oscillator.start(now)
  oscillator.stop(now + duration + 0.02)
}

export type KeySoundKind = 'key' | 'error' | 'done'

export function playKeySound(kind: KeySoundKind = 'key'): void {
  const ctx = context()
  if (!ctx) return
  const now = ctx.currentTime
  if (kind === 'key') {
    noiseBurst(ctx, now, 0.045)
    tone(ctx, now, 1450 + Math.random() * 360, 'square', 0.028, 0.02)
    return
  }
  if (kind === 'error') {
    tone(ctx, now, 190, 'sawtooth', 0.14, 0.045, 105)
    return
  }
  tone(ctx, now, 620, 'triangle', 0.12, 0.035)
  tone(ctx, now + 0.09, 880, 'triangle', 0.1, 0.028)
}

export function primeSound(): void {
  context()
}
