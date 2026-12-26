// 一体分の待機動作を先に評価し、視線・身体・表情で同じ時刻の結果を共有します。
import type { VRM, VRMLookAtBoneApplier } from '@pixiv/three-vrm'
import { Behavior, Idle, Posture, resting, type Rotate } from './idle'
import { MicroFace } from './face'
import { WeightShift } from './WeightShift'

interface Frame {
  blocked: boolean
  primary: number
  dance: number
  follow: number
  active: boolean
  tag: boolean
  speaking: boolean
}

type Delta = Parameters<Rotate>

/** 可動域の違うモデルでも、視線が端に張り付かないよう制限します。 */
function eyeInput(value: number, map: VRMLookAtBoneApplier['rangeMapVerticalUp'] | undefined, limit: number) {
  const fraction = Math.min(0.9, limit / (map?.outputScale || 1), Math.abs(value) * 0.72)
  return Math.sign(value) * fraction * (map?.inputMaxValue || 90)
}

export class IdleMotion {
  private idle: Idle
  private stance: Posture
  private behavior: Behavior
  private face: MicroFace
  private readonly legs?: WeightShift
  private time = 0
  private gain = 1
  private paused = false
  private deltas: Delta[] = []
  private count = 0
  private gazeTimer = 0
  private smallX = 0
  private smallY = 0
  private x = 0
  private y = 0
  yaw = 0
  pitch = 0
  blink = 0
  expression = { happy: 0, relaxed: 0, surprised: 0, aa: 0 }
  private dt = 0

  /** 立位を取得できるロード直後に一度だけ生成します。 */
  constructor(
    vrm: VRM,
    private readonly random = Math.random,
  ) {
    this.idle = new Idle(random)
    this.stance = new Posture(random)
    this.behavior = new Behavior(random)
    this.face = new MicroFace(random)
    this.legs = WeightShift.create(vrm, random)
  }

  /** 主動作中に抽選を蓄積せず、復帰時は休息から始めます。 */
  step(delta: number, { blocked, primary, dance, follow, active, tag, speaking }: Frame) {
    const dt = Math.min(delta, 0.05)
    this.dt = dt
    this.time += dt
    this.count = 0
    this.gain = Math.max(0, Math.min(1 - primary, 1 - dance, this.gain + (blocked ? -dt / 0.35 : dt / 1.2)))
    if (this.gain === 0 && !this.paused) {
      this.idle = new Idle(this.random)
      this.stance = new Posture(this.random)
      this.behavior = new Behavior(this.random)
      this.face = new MicroFace(this.random)
      this.legs?.reset()
      this.paused = true
    }
    if (!blocked) this.paused = false
    const { idle, stance, behavior } = this
    if (!this.paused) {
      const auto = !blocked && active
      if (!auto) {
        idle.pending = idle.pendingSecond = 0
        behavior.follow = []
        idle.next = Math.max(idle.next, idle.time + 2)
      }
      // 呼吸だけを加え、揺れと腕のノイズは本体のものを使います。
      const phase = idle.breathPhase()
      const ramp = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
      const quiet = ramp(phase / 0.15) * (1 - ramp((phase - 0.8) / 0.2))
      const breath = (1 - quiet) * Math.sin(1.46 * this.time + 0.48 * Math.sin(0.63 * this.time))
      this.collect('spine', 0.28 * breath, 0, 0)
      this.collect('chest', 0.64 * breath, 0, 0)
      this.collect('neck', -0.42 * breath, 0, 0)
      resting(this.time, 0.32, this.collect)
      stance.step(dt, !auto || !!idle.id || !!idle.pending || !!behavior.follow.length, 1, this.collect)
      idle.gazeWeight = 1 - follow
      behavior.step(dt, idle, stance, auto, true, 1, this.collect)
    }
    this.updateFace(dt, active, tag, speaking, blocked)
    this.updateEyes(dt, follow, blocked)
  }

  /** 口と表情の出力を即座に譲り、瞬きは通常の波形を維持します。 */
  private updateFace(dt: number, active: boolean, tag: boolean, speaking: boolean, blocked: boolean) {
    const { idle, gain } = this
    const values = this.face.step(dt, idle, {
      gain: 1.5,
      tag: tag || blocked ? 1 : 0,
      speaking,
      enabled: active && !blocked,
    })
    const free = active && !tag && !speaking && !blocked ? gain : 0
    this.expression = {
      happy: values.happy * free,
      relaxed: values.relaxed * free,
      surprised: values.surprised * free,
      aa: values.aa * free,
    }
    this.blink = Math.max(values.blink, idle.breathEyes() * free)
  }

  /** 視線の動作とサッカードを排他にし、顔追跡中に以前の注視先を忘れます。 */
  private updateEyes(dt: number, follow: number, blocked: boolean) {
    const { idle, gain } = this
    const target = idle.gaze()
    if (follow > 0.01 || blocked) {
      this.smallX = this.smallY = 0
      this.gazeTimer = 1
    } else if ((this.gazeTimer -= dt) <= 0) {
      this.gazeTimer = 1.8 + this.random() * 3.7
      this.smallX = (this.random() - 0.5) * 0.44
      this.smallY = (this.random() - 0.5) * 0.3
    }
    const subtle = !target && idle.breathPhase() < 0
    const blend = 1 - Math.exp(-dt * 27)
    this.x += ((subtle ? this.smallX : 0) - this.x) * blend
    this.y += ((subtle ? this.smallY : 0) - this.y) * blend
    this.yaw = ((target?.yaw || 0) + this.x) * gain
    this.pitch = ((target?.pitch || 0) + this.y) * gain
  }

  /** 視線先行の比率をモデルの LookAt 入力角度へ変換します。 */
  gaze(look: NonNullable<VRM['lookAt']>) {
    const a = look.applier as Partial<VRMLookAtBoneApplier>
    const inner = a.rangeMapHorizontalInner,
      outer = a.rangeMapHorizontalOuter
    const horizontal = (inner?.outputScale || 0) > (outer?.outputScale || 0) ? inner : outer
    const vertical = this.pitch < 0 ? a.rangeMapVerticalDown : a.rangeMapVerticalUp
    return { yaw: eyeInput(this.yaw, horizontal, 12), pitch: eyeInput(this.pitch, vertical, 9) }
  }

  /** 回転を軸ごとに足し合わせず、生成順に再利用可能な領域へ保存します。 */
  private collect: Rotate = (bone, x, y, z) => {
    const item = (this.deltas[this.count] ??= [bone, x, y, z])
    item[0] = bone
    item[1] = x
    item[2] = y
    item[3] = z
    this.count++
  }

  /** 本体の基準姿勢が確定してから動いた分だけをラジアンで渡します。 */
  apply(weight: number, follow: number, rotate: Rotate) {
    for (let i = 0; i < this.count; i++) {
      const [bone, x, y, z] = this.deltas[i]
      const tracking = bone === 'head' || bone === 'neck'
      const k = (Math.PI / 180) * 1.4 * this.gain * weight * (tracking ? 1 - follow : 1)
      rotate(bone, x * k, y * k, z * k)
    }
  }

  /** 腰への反応を含めた後、手足の局所反応とダンスの前に接地します。 */
  ground(weight: number) {
    this.legs?.step(this.dt, !!this.idle.id || this.stance.time < this.stance.duration, weight, this.gain)
  }
}
