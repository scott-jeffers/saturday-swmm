/** The mission's sounds, made on the spot, and the voice: a recording of each line in ./voice, or the device's own voice where there is none. */
import { LINES, type Line } from './lines'

const RECORDED = import.meta.glob<string>('./voice/*.mp3', { eager: true, query: '?url', import: 'default' })
const clips = new Map<Line, Promise<AudioBuffer>>()
let voice: AudioBufferSourceNode | null = null
/** Counts the lines asked for, so one that loads late doesn't talk over the next. */
let turn = 0

let ctx: AudioContext | null = null
/** A game is on the screen. */
let live = false
let slurpGain: GainNode | null = null
let muted = false

const KEY = 'epanet-mission-muted'
try {
  muted = localStorage.getItem(KEY) === '1'
} catch {
  /* storage blocked: sound on */
}

export const isMuted = () => muted
export function setMuted(m: boolean) {
  muted = m
  try {
    localStorage.setItem(KEY, m ? '1' : '0')
  } catch {
    /* not kept */
  }
  if (m) {
    slurp(0)
    hush()
  }
}

/** Browsers allow sound only after a tap: call this from one. */
export function wakeSound() {
  live = true
  try {
    ctx ??= new AudioContext()
    void ctx.resume()
  } catch {
    ctx = null
  }
}

// A call, another app or a locked screen can pause the sound for good on a phone: any tap wakes it.
window.addEventListener('pointerup', () => {
  if (ctx && ctx.state !== 'running' && live) void ctx.resume().catch(() => {})
})

function note(freq: number, at: number, len: number, type: OscillatorType = 'triangle', vol = 0.18, to?: number) {
  if (!ctx || muted || ctx.state !== 'running') return
  const t = ctx.currentTime + at
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + len)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(vol, t + 0.01)
  g.gain.exponentialRampToValueAtTime(0.001, t + len)
  o.connect(g).connect(ctx.destination)
  o.start(t)
  o.stop(t + len + 0.05)
}

export const sounds = {
  valve: () => [0, 0.09, 0.18].forEach((t, i) => note(220 - i * 30, t, 0.09, 'square', 0.07)),
  stuck: () => [0, 0.12].forEach((t) => note(95, t, 0.12, 'sawtooth', 0.12)),
  arrive: () => note(900, 0, 1.2, 'sine', 0.12, 180),
  trapped: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.11, 0.3)),
  /** A leg: higher towers ring higher. */
  leg: (legs: number) => note(260 * 2 ** (legs / 8), 0, 0.22, 'triangle', 0.16),
  move: () => [330, 440].forEach((f, i) => note(f, i * 0.08, 0.15)),
  zap: () => note(1400, 0, 0.9, 'sawtooth', 0.07, 120),
  burst: () => [0, 0.1, 0.2, 0.3].forEach((t, i) => note(140 - i * 20, t, 0.3, 'sawtooth', 0.12, 60)),
  lost: () => [392, 330, 262].forEach((f, i) => note(f, i * 0.25, 0.4, 'triangle', 0.15)),
  won: () => [523, 523, 523, 698, 880, 1047].forEach((f, i) => note(f, i * 0.14, 0.4)),
}

/** The straw's slurp: filtered noise that wobbles; `level` 0 to 1. */
export function slurp(level: number) {
  if (!ctx || ctx.state !== 'running') return
  if (!slurpGain) {
    if (!level) return
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 700
    f.Q.value = 6
    const wob = ctx.createOscillator()
    wob.frequency.value = 7
    const depth = ctx.createGain()
    depth.gain.value = 350
    wob.connect(depth).connect(f.frequency)
    slurpGain = ctx.createGain()
    slurpGain.gain.value = 0
    src.connect(f).connect(slurpGain).connect(ctx.destination)
    src.start()
    wob.start()
  }
  slurpGain.gain.setTargetAtTime(muted ? 0 : level * 0.35, ctx.currentTime, 0.15)
}

function hush() {
  turn++
  voice?.stop()
  voice = null
  window.speechSynthesis?.cancel()
}

function speak(text: string) {
  const s = window.speechSynthesis
  if (!s) return
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'en-US'
  u.rate = 1.05
  s.speak(u)
}

/** A line's recording, read once. */
function clip(line: Line, on: AudioContext): Promise<AudioBuffer> {
  const url = RECORDED[`./voice/${line}.mp3`]
  if (!url) return Promise.reject(new Error(`no recording of ${line}`))
  let c = clips.get(line)
  if (!c) {
    c = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => on.decodeAudioData(data))
    clips.set(line, c)
    // A failed download is tried again the next time.
    c.catch(() => clips.delete(line))
  }
  return c
}

/** Read the recordings ahead of time, so each plays the moment it's needed. */
export function loadVoice() {
  if (ctx) for (const line of Object.keys(LINES) as Line[]) clip(line, ctx).catch(() => {})
}

/** Say a line. It plays through the same audio as the effects, which one tap unlocks for good (an <audio> element needs a tap each time on an iPhone). */
export function say(line: Line) {
  hush()
  if (muted) return
  const on = ctx
  if (!on) return speak(LINES[line])
  const mine = turn
  clip(line, on).then(
    (buffer) => {
      if (mine !== turn || on !== ctx) return
      voice = on.createBufferSource()
      voice.buffer = buffer
      voice.connect(on.destination)
      voice.start()
    },
    () => mine === turn && speak(LINES[line]),
  )
}

export function stopSounds() {
  live = false
  slurp(0)
  hush()
  // Kept, not closed: a tap unlocked it, and the next level may start without another.
  void ctx?.suspend().catch(() => {})
}
/** A tap has unlocked the sound on this visit. */
export const soundReady = () => ctx != null
