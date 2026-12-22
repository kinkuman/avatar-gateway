// 音源前処理で作った timeline.json を安全に読み、再生時刻から演出値を取り出す。
// バックエンドの dance_preprocess.py とスキーマを共有する（version=2）。

export interface DanceSection {
  start: number
  end: number
  energy: number
}

export interface DanceWindow {
  start: number
  end: number
}

export interface DanceTimeline {
  version: number
  duration: number
  bpm: number
  offset: number
  sections: DanceSection[]
  mouth: { fps: number; values: number[] }
  blink: { times: number[] }
  happy: { windows: DanceWindow[] }
  source?: { track_id: string; suffix: string }
}

export const DANCE_TIMELINE_VERSION = 2
const SECTION_BLEND_SECONDS = 1.5
const BLINK_DURATION_SECONDS = 0.18

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** サーバーJSONを検証し、壊れていれば null を返す（描画ループは null 前提で動く）。 */
export function parseDanceTimeline(raw: unknown): DanceTimeline | null {
  if (typeof raw !== 'object' || raw === null) return null
  const data = raw as Record<string, unknown>
  if (data.version !== DANCE_TIMELINE_VERSION) return null
  if (!isFiniteNumber(data.duration) || data.duration <= 0) return null
  if (!isFiniteNumber(data.bpm) || data.bpm < 40 || data.bpm > 200) return null
  if (!isFiniteNumber(data.offset) || data.offset < 0) return null

  const sectionsRaw = Array.isArray(data.sections) ? data.sections : []
  const sections: DanceSection[] = []
  for (const item of sectionsRaw) {
    if (typeof item !== 'object' || item === null) continue
    const section = item as Record<string, unknown>
    if (!isFiniteNumber(section.start) || !isFiniteNumber(section.end) || !isFiniteNumber(section.energy)) continue
    if (section.end <= section.start || section.energy < 0 || section.energy > 2) continue
    sections.push({ start: section.start, end: section.end, energy: section.energy })
  }
  sections.sort((a, b) => a.start - b.start)

  const mouthRaw = data.mouth as Record<string, unknown> | undefined
  const fps = mouthRaw && isFiniteNumber(mouthRaw.fps) && mouthRaw.fps > 0 ? mouthRaw.fps : 0
  const values = Array.isArray(mouthRaw?.values)
    ? (mouthRaw!.values as unknown[]).filter(isFiniteNumber).map((v) => Math.max(0, Math.min(1, v)))
    : []
  if (fps <= 0 || values.length === 0) return null

  const blinkTimes = Array.isArray((data.blink as Record<string, unknown> | undefined)?.times)
    ? ((data.blink as Record<string, unknown>).times as unknown[]).filter(isFiniteNumber)
    : []

  const happyRaw = Array.isArray((data.happy as Record<string, unknown> | undefined)?.windows)
    ? ((data.happy as Record<string, unknown>).windows as unknown[])
    : []
  const windows: DanceWindow[] = []
  for (const item of happyRaw) {
    if (typeof item !== 'object' || item === null) continue
    const win = item as Record<string, unknown>
    if (isFiniteNumber(win.start) && isFiniteNumber(win.end) && win.end > win.start) {
      windows.push({ start: win.start, end: win.end })
    }
  }

  return {
    version: DANCE_TIMELINE_VERSION,
    duration: data.duration,
    bpm: data.bpm,
    offset: data.offset,
    sections,
    mouth: { fps, values },
    blink: { times: blinkTimes.map((t) => Math.max(0, t as number)) },
    happy: { windows },
    source: typeof data.source === 'object' && data.source !== null
      ? (data.source as DanceTimeline['source'])
      : undefined,
  }
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value))
}

/** セクション境界を約1.5秒で直線補間し、サビの出入りを滑らかにする。 */
export function energyAt(timeline: DanceTimeline, t: number): number {
  const sections = timeline.sections
  if (sections.length === 0) return 0.82
  let index = 0
  for (let i = 0; i < sections.length; i += 1) {
    if (t >= sections[i].start) index = i
    else break
  }
  const current = sections[index]
  if (index > 0 && t - current.start < SECTION_BLEND_SECONDS) {
    const previous = sections[index - 1]
    const progress = clamp((t - current.start) / SECTION_BLEND_SECONDS, 0, 1)
    return previous.energy + (current.energy - previous.energy) * progress
  }
  return current.energy
}

/** 24fps口カーブを線形補間して再生時刻の口開度へ変える。 */
export function mouthAt(timeline: DanceTimeline, t: number): number {
  const { fps, values } = timeline.mouth
  const pos = clamp(t, 0, (values.length - 1) / fps) * fps
  const lo = Math.floor(pos)
  const hi = Math.min(values.length - 1, lo + 1)
  const frac = pos - lo
  return values[lo] * (1 - frac) + values[hi] * frac
}

/** 瞬き時刻の周辺だけ 0→1→0 の閉眼カーブを返す（1=閉）。 */
export function blinkAt(timeline: DanceTimeline, t: number): number {
  for (const time of timeline.blink.times) {
    const delta = t - time
    if (delta >= 0 && delta <= BLINK_DURATION_SECONDS) {
      const phase = delta / BLINK_DURATION_SECONDS
      return (1 - Math.cos(phase * 2 * Math.PI)) * 0.5
    }
  }
  return 0
}

/** サビ窓では笑顔寄与を上げ、境界は1秒でフェードする。 */
export function happyAt(timeline: DanceTimeline, t: number): number {
  const fade = 1
  for (const win of timeline.happy.windows) {
    if (t >= win.start - fade && t <= win.end + fade) {
      const edge = Math.min(t - (win.start - fade), (win.end + fade) - t)
      return 1.0 * clamp(edge / fade, 0, 1)
    }
  }
  return 0.06
}
