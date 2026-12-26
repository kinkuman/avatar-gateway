// Idle Motion Lab v0.16 の重心移動を、モデルの立位を基準とする二節の脚 IK で支えます。
import { Object3D, Quaternion, Vector3 } from 'three'
import type { VRM } from '@pixiv/three-vrm'

const forward = new Vector3(0, 0, 1)
const position = (node: Object3D) => node.getWorldPosition(new Vector3())
const rotation = (node: Object3D) => node.getWorldQuaternion(new Quaternion())

/** 立位の足首と膝の曲がる向きを保存し、モデルの移動と一緒に接地点も動かします。 */
function captureLeg(vrm: VRM, side: 'left' | 'right', hip: Object3D) {
  const thigh = vrm.humanoid.getNormalizedBoneNode(`${side}UpperLeg`)
  const shin = vrm.humanoid.getNormalizedBoneNode(`${side}LowerLeg`)
  const foot = vrm.humanoid.getNormalizedBoneNode(`${side}Foot`)
  if (!thigh || !shin || !foot || thigh.parent !== hip || shin.parent !== thigh || foot.parent !== shin)
    return
  const root = position(thigh),
    knee = position(shin),
    anchor = position(foot)
  const a = root.distanceTo(knee),
    b = knee.distanceTo(anchor),
    span = root.distanceTo(anchor)
  if (Math.min(a, b) < 0.001 || root.y - anchor.y < 0.75 * (a + b)) return
  const line = anchor.clone().sub(root).normalize()
  const pole = knee.clone().sub(root)
  pole.addScaledVector(line, -pole.dot(line))
  if (pole.length() < span * 0.0001 || pole.z < 0) pole.copy(forward)
  return {
    thigh,
    shin,
    foot,
    a,
    b,
    span,
    anchor,
    pole: pole.normalize(),
    offset: root.clone().sub(position(hip)).applyQuaternion(rotation(hip).invert()),
    upper: knee.clone().sub(root).normalize(),
    lower: anchor.clone().sub(knee).normalize(),
    thighRot: rotation(thigh),
    shinRot: rotation(shin),
    footRot: rotation(foot),
  }
}
type Leg = NonNullable<ReturnType<typeof captureLeg>>

/** 関節の元のねじれを維持し、足首の向きを固定してつま先の滑りも防ぎます。 */
function solve(leg: Leg, root: Vector3, pelvis: Quaternion, blend: number) {
  const { anchor, a, b, pole } = leg
  const line = anchor.clone().sub(root)
  const distance = line.length()
  const dir = line.normalize()
  const along = (a * a - b * b + distance * distance) / (2 * distance)
  const height = Math.sqrt(Math.max(0, a * a - along * along))
  const bend = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize()
  const knee = root.clone().addScaledVector(dir, along).addScaledVector(bend, height)
  const upper = new Quaternion()
    .setFromUnitVectors(leg.upper, knee.clone().sub(root).normalize())
    .multiply(leg.thighRot)
  const lower = new Quaternion()
    .setFromUnitVectors(leg.lower, anchor.clone().sub(knee).normalize())
    .multiply(leg.shinRot)
  leg.thigh.quaternion.slerp(pelvis.clone().invert().multiply(upper), blend)
  leg.shin.quaternion.slerp(upper.invert().multiply(lower), blend)
  leg.foot.quaternion.slerp(lower.invert().multiply(leg.footRot), blend)
}

export class WeightShift {
  private value = 0
  private from = 0
  private target = 0
  private duration = 0
  private elapsed = 0
  private wait = 2
  private readonly length: number
  private readonly travel: number
  private readonly center: Vector3
  private readonly frame: Quaternion
  private readonly scale: number
  private readonly rest: Quaternion

  /** 初期配置の座標系で解き、ローカル差分だけを出力するため再配置後も接地が追従します。 */
  private constructor(
    private hip: Object3D,
    private spine: Object3D | null,
    private legs: Leg[],
    private random: () => number,
  ) {
    this.center = position(hip)
    this.rest = hip.quaternion.clone()
    this.frame = rotation(hip).multiply(this.rest.clone().invert())
    this.scale = hip.parent!.getWorldScale(new Vector3()).x
    const width = legs[0].anchor.x - legs[1].anchor.x
    this.length = Math.min(...legs.map((l) => l.span))
    this.travel = Math.sign(width) * Math.min(0.079 * this.length, 0.38 * Math.abs(width))
  }

  /** 骨が足りないモデルや立位を仮定できないモデルでは上半身だけを動かします。 */
  static create(vrm: VRM, random = Math.random) {
    const hip = vrm.humanoid.getNormalizedBoneNode('hips')
    if (!hip?.parent) return
    const { x, y, z } = hip.parent.getWorldScale(new Vector3())
    if (x <= 0 || Math.max(Math.abs(x - y), Math.abs(x - z)) > x * 0.0001) return
    const left = captureLeg(vrm, 'left', hip),
      right = captureLeg(vrm, 'right', hip)
    if (!left || !right || Math.abs(left.anchor.x - right.anchor.x) < 0.0001) return
    return new WeightShift(hip, vrm.humanoid.getNormalizedBoneNode('spine'), [left, right], random)
  }

  /** 主動作へ完全に譲ったら途中の重心移動を破棄し、復帰後は中央から始めます。 */
  reset() {
    this.value = this.from = this.target = this.duration = this.elapsed = 0
    this.wait = 2
  }

  /** 重心の移動中は滑らかに完走し、仕草や姿勢変更の最中は次の移動を保留します。 */
  private advance(dt: number, busy: boolean) {
    if (this.elapsed < this.duration) {
      this.elapsed = Math.min(this.duration, this.elapsed + dt)
      const t = this.elapsed / this.duration
      this.value = this.from + (this.target - this.from) * t * t * t * (10 + t * (-15 + 6 * t))
    } else if ((this.wait -= dt) <= 0 && !busy) {
      const side = this.value === 0 ? (this.random() < 0.5 ? 1 : -1) : -Math.sign(this.value)
      this.target = this.value !== 0 && this.random() < 0.48 ? 0 : side * (0.68 + 0.32 * this.random())
      this.from = this.value
      this.elapsed = 0
      this.duration = 1.9 + this.random() * 1.4 + 0.6 * Math.abs(this.target - this.value)
      this.wait = this.target === 0 ? 4 + this.random() * 7 : 9 + this.random() * 14
    }
  }

  /** 主動作の移動量を保持し、待機の寄与がなくなると一切書き込みません。 */
  step(dt: number, busy: boolean, weight: number, blend: number) {
    if (blend <= 0) return
    this.advance(dt, busy)
    const v = this.value * weight * Math.sign(this.travel)
    const roll = 0.065 * v * Math.abs(v)
    const shift = new Vector3(Math.abs(this.travel) * v, 0, 0)
    // VRMA の骨盤を接地目標へ引き戻さず、待機側の腰の揺れとタッチを含めて解きます。
    const pelvis = new Quaternion()
      .setFromAxisAngle(forward, roll)
      .multiply(this.frame)
      .multiply(this.rest.clone().slerp(this.hip.quaternion, blend))
    const roots = this.legs.map((l) => l.offset.clone().applyQuaternion(pelvis).add(this.center).add(shift))
    let drop = 0
    for (const [i, leg] of this.legs.entries()) {
      const d = roots[i].clone().sub(leg.anchor)
      const reach = Math.sqrt(Math.max(0, leg.span ** 2 - d.x ** 2 - d.z ** 2))
      drop = Math.max(drop, d.y - reach)
    }
    shift.y = -drop - 0.0018 * this.length * v * v
    for (const [i, leg] of this.legs.entries()) {
      roots[i].y += shift.y
      solve(leg, roots[i], pelvis, blend)
    }
    const axis = forward.clone().applyQuaternion(this.frame.clone().invert())
    this.hip.position.addScaledVector(shift.applyQuaternion(this.frame.clone().invert()), blend / this.scale)
    this.hip.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, roll * blend))
    if (this.spine) {
      axis.applyQuaternion(this.hip.quaternion.clone().invert())
      this.spine.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, -roll * 1.25 * blend))
    }
  }
}
