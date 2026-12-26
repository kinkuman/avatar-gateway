// IvyDance(dance.mjs)のプロシージャルダンスを timeline.json 駆動で再現する。
// 骨格は「リセット基準からの差分」として書き、VrmRuntime が合成重みでブレンドする。
// 顔（口・瞬き・笑顔）は timeline.ts の曲線として VrmRuntime 側が扱うためここでは書かない。
import * as THREE from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'

const { sin, PI } = Math

/** timeline.ts の DanceTimeline のうちダンスが必要とする最小部分（importループ回避）。 */
export interface DanceClock {
  bpm: number
  offset: number
}

export interface DanceBoneDelta {
  bone: VRMHumanBoneName
  x: number
  y: number
  z: number
}

export interface DancePose {
  deltas: Map<string, DanceBoneDelta>
  hipsOffset: { x: number; y: number }
}

const DANCE_BONES = [
  'hips',
  'spine',
  'chest',
  'head',
  'leftUpperLeg',
  'rightUpperLeg',
  'leftUpperArm',
  'rightUpperArm',
  'leftLowerArm',
  'rightLowerArm',
  'leftHand',
  'rightHand',
] as const

const FINGER_BONES = ['Index', 'Middle', 'Ring', 'Little'] as const
const FINGER_PARTS = ['Proximal', 'Intermediate', 'Distal'] as const

/** dance.mjs と同じ左右軸補正: 静止姿勢の左腕x符号、無ければVRM0/-1 VRM1/+1。 */
function detectSideSign(vrm: VRM): number {
  const leftLowerArmX = vrm.humanoid.getNormalizedBoneNode('leftLowerArm')?.position.x
  if (leftLowerArmX !== undefined && leftLowerArmX !== 0) return Math.sign(leftLowerArmX)
  return vrm.meta?.metaVersion === '1' ? 1 : -1
}

/** 再生時刻 t のダンス姿勢差分（energy は呼び出し側が timeline から補間済みの値）。 */
export function computeDancePose(
  clock: DanceClock,
  t: number,
  side: number,
  energy: number,
): DancePose {
  const beat = (t - clock.offset) * 2 * PI * clock.bpm / 60
  const sw = sin(beat * 0.5)
  const lift = (1 - Math.cos(beat)) * 0.5
  const dx = 0.042 * sw * energy

  const deltas = new Map<string, DanceBoneDelta>()
  const rot = (bone: string, x: number, y: number, z: number) => {
    deltas.set(bone, { bone: bone as VRMHumanBoneName, x, y, z })
  }

  rot('spine', 0.025 * sin(beat), 0.14 * sin(t * 1.6), 0.055 * sw)
  rot('chest', -0.08 + 0.026 * sin(beat - 0.6), 0.09 * sw, -0.025 * sw)
  // サビの深いくちばし下げ(chorus項)は energy が 1.25 の時点で近似されるので省く。
  rot('head', 0.04 + 0.06 * sin(beat - 0.9), 0.18 * sin(t * 1.3), 0.085 * sin(t * 2.4))

  for (const s of [1, -1]) {
    const prefix = s === 1 ? 'left' : 'right'
    const reach = Math.min(1.38, ((0.5 + 0.5 * sin(t * 1.22 + s * 1.6)) ** 2) * energy)
    const fold = (0.5 + 0.5 * Math.cos(t * 1.37 + s)) ** 2
    rot(`${prefix}UpperLeg`, 0, 0, -s * 0.12 - dx)
    rot(`${prefix}UpperArm`, 0, -s * (0.25 + 0.35 * reach), s * (1.32 - 1.05 * reach + 0.09 * sw))
    rot(`${prefix}LowerArm`, 0, -s * (0.2 + 0.95 * fold), -s * (0.14 + 0.91 * fold))
    rot(`${prefix}Hand`, 0.14 * sw, 0, -s * 0.19)
    for (const f of FINGER_BONES) {
      for (const part of FINGER_PARTS) {
        rot(`${prefix}${f}${part}`, 0, 0, s * (0.18 + 0.19 * fold))
      }
    }
  }

  return { deltas, hipsOffset: { x: -side * dx, y: -0.013 * lift * energy } }
}

/** dance.mjs の rot() と同じ局所回転（ZYX → 静止回転へ premultiply）。 */
export function applyDanceDelta(
  node: { quaternion: THREE.Quaternion },
  base: THREE.Quaternion,
  side: number,
  x: number,
  y: number,
  z: number,
  weight: number,
): void {
  const target = base.clone()
  const local = new THREE.Quaternion().setFromEuler(new THREE.Euler(-side * x, y, -side * z, 'ZYX'))
  target.premultiply(local)
  // 合成元はノード現在値＝ランタイムが毎フレーム書き直した待機姿勢(Base Pose込み)。
  // Rest(T字)を合成元にするとフェード中にT字ポーズを通過・滞留していた。
  if (weight >= 0.999) {
    node.quaternion.copy(target)
  } else {
    node.quaternion.slerp(target, weight)
  }
}

export interface DanceController {
  update(time: number, weight: number, strength?: number): void
  reset(): void
}

/** VRMへ直接ダンス姿勢を書き込むコントローラ（vrm.update() は VrmRuntime 側が呼ぶ）。
 *  baseRotations を渡すとそこを静止姿勢とする（アバゲの Base Pose 込み姿勢を
 *  誤って基準にすると腕だけ二重オフセットになるため、ランタイムの Rest を使う）。 */
export function createDance(
  vrm: VRM,
  clock: DanceClock,
  energyOf: (t: number) => number,
  baseRotations?: Map<string, THREE.Quaternion>,
  restHips?: THREE.Vector3,
): DanceController | null {
  const get = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name)
  const hips = get('hips')
  if (!hips) return null
  const side = detectSideSign(vrm)
  // 曲の読込時に体重が片脚に乗っていても、ダンスの中心は立位に固定します。
  const origin = (restHips ?? hips.position).clone()

  const cache = new Map<string, { node: ReturnType<typeof get>, base: THREE.Quaternion }>()
  const capture = (name: VRMHumanBoneName) => {
    const node = get(name)
    if (!node) return
    const base = baseRotations?.get(name) ?? node.quaternion
    cache.set(name, { node, base: base.clone() })
  }
  for (const bone of DANCE_BONES) capture(bone)
  for (const f of FINGER_BONES) {
    for (const part of FINGER_PARTS) capture(`left${f}${part}` as VRMHumanBoneName)
    for (const part of FINGER_PARTS) capture(`right${f}${part}` as VRMHumanBoneName)
  }

  return {
    update(time: number, weight: number): void {
      const pose = computeDancePose(clock, time, side, energyOf(time))
      // 待機から移る間はそのフレームの腰位置を残し、足運びと同時に切り替えます。
      if (restHips) hips.position.lerp(origin, weight)
      else hips.position.copy(origin)
      hips.position.x += pose.hipsOffset.x * weight
      hips.position.y += pose.hipsOffset.y * weight
      for (const [name, delta] of pose.deltas) {
        const entry = cache.get(name)
        if (!entry?.node) continue
        applyDanceDelta(entry.node, entry.base, side, delta.x, delta.y, delta.z, weight)
      }
    },
    reset(): void {
      hips.position.copy(origin)
      for (const { node, base } of cache.values()) {
        if (node) node.quaternion.copy(base)
      }
    },
  }
}
