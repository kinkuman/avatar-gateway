// 待機中の微表情と瞬きの候補を作り、最終的な合成は本体に任せます。
import type { Idle } from './idle'
const fadeFace = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
const pulseFace = (t: number, a: number, b: number, c: number, d: number) =>
  fadeFace((t - a) / (b - a)) * (1 - fadeFace((t - c) / (d - c)))
export class MicroFace {
  random: () => number
  next: number
  age: number
  duration: number
  kind: string
  size = 0
  blinkTime: number
  blinkKind: string
  weight: number
  available: number
  // モデル間で瞬きや表情の途中経過を共有しません。
  constructor(random = Math.random) {
    this.random = random
    this.next = 2.8
    this.age = 0
    this.duration = 0
    this.kind = ''
    this.blinkTime = -2
    this.blinkKind = 'normal'
    this.weight = 1
    this.available = 1
  }
  // 瞬きと口元の波形は別々に開始します。
  trigger(kind: string) {
    if (kind === 'slow' || kind === 'double') {
      this.blinkKind = kind
      this.blinkTime = 0
    } else {
      this.kind = kind
      this.age = 0
      this.duration = 2.3 + this.random() * 1.7
      this.size = 0.72 + 0.28 * this.random()
    }
  }
  // 感情指定と発話を優先し、仕草の進行に表情を合わせます。
  step(
    dt: number,
    idle: Idle,
    { gain = 1, enabled = true, tag = 0, speaking = false, body = 1, blinkOwner = false } = {},
  ) {
    const approach = (x: number, y: number, s: number) => x + (y - x) * (1 - Math.exp(-dt * s))
    this.weight = approach(this.weight, enabled ? gain : 0, 8)
    const free = speaking ? 0 : 1 - Math.max(0, Math.min(1, tag))
    this.available = approach(this.available, free, free < this.available ? 24 : 3)
    const w = this.weight * this.available
    this.blinkTime += dt
    const b = this.blinkTime
    const basic = pulseFace(b, 0, 0.07, 0.083, 0.21)
    const blink =
      this.blinkKind === 'slow'
        ? pulseFace(b, 0, 0.145, 0.19, 0.45)
        : this.blinkKind === 'double'
          ? Math.max(basic, pulseFace(b, 0.3, 0.365, 0.38, 0.51))
          : basic
    const amount = fadeFace(w)
    const natural = basic + (blink - basic) * amount
    if (b > 0.53) {
      this.blinkTime = -1.7 - this.random() * 3.7
      const p = this.random()
      this.blinkKind = p < 0.12 ? 'double' : p < 0.31 ? 'slow' : 'normal'
    }
    this.age += dt
    if (this.kind && this.age >= this.duration) {
      this.kind = ''
      this.next = 4 + this.random() * 7
    }
    if (!this.kind && !idle.id && enabled && free === 1 && (this.next -= dt) <= 0) {
      this.trigger(['soft', 'smile', 'lips', 'soft'][Math.floor(this.random() * 4)])
    }
    const wave = this.kind ? pulseFace(this.age / this.duration, 0, 0.34, 0.49, 1) * this.size : 0
    const phase = (id: number) =>
      idle.id === id
        ? idle.time / idle.primaryDuration
        : idle.second === id
          ? (idle.time - idle.delay) / idle.secondaryDuration
          : -1
    const follow = (id: number, a: number, b: number, c: number, d: number) =>
      pulseFace(phase(id), a, b, c, d) * body * (idle.second === id ? 0.7 : 1)
    const neck = follow(2, 0.13, 0.36, 0.6, 0.89)
    const shoulders = follow(5, 0.08, 0.23, 0.29, 0.47) + follow(5, 0.54, 0.69, 0.76, 0.97)
    const breathe = follow(6, 0.21, 0.46, 0.65, 0.94)
    const exhale = follow(6, 0.43, 0.55, 0.67, 0.94)
    const up = follow(11, 0.02, 0.22, 0.43, 0.75)
    const soft = this.kind === 'soft' ? wave : 0
    const smile = this.kind === 'smile' ? wave : 0
    const lids = (0.085 * soft + 0.12 * neck + 0.065 * shoulders) * w
    const lip = this.kind === 'lips' ? wave : 0
    return {
      blink: blinkOwner ? 0 : Math.max(natural, lids),
      relaxed: Math.min(0.15, (0.115 * soft + 0.1 * breathe + 0.048 * neck) * w),
      happy: Math.min(0.12, (0.095 * smile + 0.035 * breathe) * w),
      surprised: Math.min(0.05, 0.04 * up * w),
      aa: speaking ? 0 : Math.min(0.03, (0.027 * lip + 0.027 * exhale) * w),
    }
  }
}
