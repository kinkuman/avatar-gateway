// カメラ映像のどこに顔があるかを、視線と顔の向きの角度へ変えます。

export interface FaceFrameBox {
  x: number
  y: number
  width: number
  height: number
}

export interface FaceFollowAngles {
  lookYaw: number
  lookPitch: number
  headYaw: number
  headPitch: number
  /** 画面中央を0、左を負、右を正にした顔の位置です。映像の左右は反転していません。 */
  horizontal: number
  /** 画面中央を0、上を負、下を正にした顔の位置です。 */
  vertical: number
  /** 基準より顔が大きいとき正、遠いとき負になる奥行きです。 */
  depth: number
}

export interface FaceFollowCandidate {
  box: FaceFrameBox
  distance: number | null
}

export const FACE_FOLLOW_LOOK_YAW_DEGREES = 24
export const FACE_FOLLOW_LOOK_PITCH_DEGREES = 16
export const FACE_FOLLOW_HEAD_YAW_DEGREES = 18
export const FACE_FOLLOW_HEAD_PITCH_DEGREES = 12
const FACE_FOLLOW_DEAD_ZONE = 0.08
/** この枠の高さを、画面までの基準距離にします。 */
const PARALLAX_REFERENCE_HEIGHT_RATIO = 0.42
/** 奥行きの振れを、近づきすぎ・遠ざかりすぎない範囲へ収めます。 */
const PARALLAX_DEPTH_LIMIT = 0.65
/** 画面の高さに対する、目から垂直なガラスまでの基準距離です。 */
export const GLASS_DISTANCE_RATIO = 0.9
/**
 * 検出ノイズを落とすローパスの速さです。
 * 60fps では1フレームあたり約0.1進み、検出値へ一気に飛びません。
 */
export const PARALLAX_SMOOTHING = 6
/** 基準より顔が大きいとき、目をガラスへ寄せる強さです。 */
const GLASS_EYE_DEPTH_SPAN = 0.45
/** 見失ってから正面へ戻し始めるまでの待ち時間です。短い途切れでは頭を動かしません。 */
export const FACE_FOLLOW_HOLD_SECONDS = 2
const FACE_FOLLOW_TRACK_RATE = 8
/** 待ちのあと、最後の向きを保ったまま影響だけを抜く速さです。 */
const FACE_FOLLOW_RETURN_RATE = 0.45

export interface FaceFollowPose {
  weight: number
  lookYaw: number
  lookPitch: number
  headYaw: number
  headPitch: number
  lostFor: number
}

export function createFaceFollowPose(): FaceFollowPose {
  return {
    weight: 0,
    lookYaw: 0,
    lookPitch: 0,
    headYaw: 0,
    headPitch: 0,
    lostFor: 0,
  }
}

/** 映像中央を正面とし、顔の位置を視線と頭の角度へ変えます。 */
export function faceFollowAngles(
  box: FaceFrameBox,
  frameWidth: number,
  frameHeight: number,
): FaceFollowAngles | null {
  if (!(frameWidth >= 1) || !(frameHeight >= 1)) return null
  if (!isFiniteBox(box)) return null
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  const horizontal = shapeOffset((centerX / frameWidth) * 2 - 1)
  const vertical = shapeOffset((centerY / frameHeight) * 2 - 1)
  // カメラ映像の左は、向き合っている相手の右です。正面を向いた顔の左を見るので、ヨーは正にします。
  const yaw = -horizontal
  // 画面の上に顔があるときは上を向く。そのままのYだと上下が逆に見えるので、ピッチの符号を反転する。
  const pitch = -vertical
  const heightRatio = box.height / frameHeight
  const depth = Math.min(
    PARALLAX_DEPTH_LIMIT,
    Math.max(-PARALLAX_DEPTH_LIMIT, (heightRatio / PARALLAX_REFERENCE_HEIGHT_RATIO) - 1),
  )
  return {
    lookYaw: normalizeAngle(yaw * FACE_FOLLOW_LOOK_YAW_DEGREES),
    lookPitch: normalizeAngle(pitch * FACE_FOLLOW_LOOK_PITCH_DEGREES),
    headYaw: normalizeAngle(yaw * FACE_FOLLOW_HEAD_YAW_DEGREES),
    headPitch: normalizeAngle(pitch * FACE_FOLLOW_HEAD_PITCH_DEGREES),
    // 映像の左へ動いた人は、画面の左側から覗き込む。表示の鏡映しは検出座標へ戻さない。
    // 顔追従のヨーは、向き合った相手の右を見るためにこの値を反転する。
    horizontal,
    vertical,
    depth,
  }
}

/** 正面の計算で残る負のゼロを、比較しやすいゼロへ揃えます。 */
function normalizeAngle(value: number): number {
  return value === 0 ? 0 : value
}

/** 登録があるときは一致した顔を、ないときはいちばん大きい顔を選びます。 */
export function chooseFollowBox(
  candidates: FaceFollowCandidate[],
  enrolled: boolean,
  maxDistance: number,
): FaceFrameBox | null {
  if (!enrolled) return largestFaceBox(candidates.map((candidate) => candidate.box))
  let best: FaceFollowCandidate | null = null
  for (const candidate of candidates) {
    if (!isFiniteBox(candidate.box)) continue
    if (candidate.distance === null || !Number.isFinite(candidate.distance)) continue
    if (candidate.distance > maxDistance) continue
    if (!best || candidate.distance < (best.distance ?? Infinity)) best = candidate
  }
  return best?.box ?? null
}

/** 面積が最大の枠を選び、動かない値は使いません。 */
export function largestFaceBox(boxes: FaceFrameBox[]): FaceFrameBox | null {
  let best: FaceFrameBox | null = null
  let bestArea = 0
  for (const box of boxes) {
    if (!isFiniteBox(box)) continue
    const area = box.width * box.height
    if (area > bestArea) {
      best = box
      bestArea = area
    }
  }
  return best
}

function isFiniteBox(box: FaceFrameBox): boolean {
  return [box.x, box.y, box.width, box.height].every((value) => Number.isFinite(value))
    && box.width > 0
    && box.height > 0
}

/** 中央付近の小さな揺れを消し、端までの動きを残します。 */
function shapeOffset(value: number): number {
  const clamped = Math.min(1, Math.max(-1, value))
  const magnitude = Math.abs(clamped)
  if (magnitude <= FACE_FOLLOW_DEAD_ZONE) return 0
  return Math.sign(clamped) * ((magnitude - FACE_FOLLOW_DEAD_ZONE) / (1 - FACE_FOLLOW_DEAD_ZONE))
}

export interface GlassPoint {
  x: number
  y: number
}

export interface GlassEye {
  /** ガラス中央を0、右を正にした目の位置です。単位は画面の高さです。 */
  x: number
  /** ガラス中央を0、上を正にした目の位置です。単位は画面の高さです。 */
  y: number
  /** 目から垂直なガラスまでの距離です。単位は画面の高さです。 */
  distance: number
}

/**
 * 映像上の顔の位置を、垂直なガラスの前にいる目の位置へ変えます。
 * 映像の左にいる顔は、画面の左側から覗き込みます。奥の点は右へ、手前の点は左へずれます。
 */
export function eyeFromFace(face: FaceFollowAngles): GlassEye {
  const span = 0.42
  return {
    x: Math.min(span, Math.max(-span, face.horizontal * span)),
    y: Math.min(span, Math.max(-span, -face.vertical * span)),
    distance: GLASS_DISTANCE_RATIO * (1 - Math.min(0.55, Math.max(-0.55, face.depth)) * GLASS_EYE_DEPTH_SPAN),
  }
}

/**
 * 目Eと部屋の点Pを結ぶ直線が、垂直なガラスを通る点です。
 * ガラスは z = 0、目は z = distance にあります。Parapeek Clock のガラス投影を、傾きなしにしたものです。
 * 奥の点は顔を動かした側へ、手前の点は反対側へずれます。
 */
export function projectThroughGlass(eye: GlassEye, point: GlassPoint & { z: number }): GlassPoint | null {
  const denominator = point.z - eye.distance
  if (!(Math.abs(denominator) > 1e-6)) return null
  const t = -eye.distance / denominator
  if (!(t > 0)) return null
  return {
    x: eye.x + t * (point.x - eye.x),
    y: eye.y + t * (point.y - eye.y),
  }
}

/**
 * 目の位置を、垂直なガラスの前のカメラ位置へ変えます。
 * ガラスはカメラから注視点までの距離に置き、画面の高さをその距離に対応させます。
 * 顔が右へ動くと、目は左から覗き込みます。奥の点は画面上で右へ、手前の点は左へずれます。
 */
export function glassCameraShift(
  eye: GlassEye,
  glassDistance: number,
): { x: number, y: number, windowX: number, windowY: number } | null {
  if (!(glassDistance > 1e-4) || !(eye.distance > 1e-4)) return null
  const scale = glassDistance / eye.distance
  const shiftX = -eye.x * scale
  const shiftY = eye.y * scale
  const behind = projectThroughGlass(
    { x: eye.x, y: eye.y, distance: eye.distance },
    { x: 0, y: 0, z: -1 },
  )
  if (!behind) return null
  return {
    x: shiftX,
    y: shiftY,
    windowX: behind.x * scale,
    windowY: behind.y * scale,
  }
}

function approach(current: number, target: number, rate: number, delta: number): number {
  const blend = 1 - Math.exp(-rate * delta)
  return current + (target - current) * blend
}

/**
 * 検出値へ一気に飛ばず、現在値を目標へ少しずつ寄せます。
 * 60fps で blend は約0.1です。delta が欠けたフレームは進めません。
 */
export function smoothParallax(current: number, target: number, delta: number): number {
  if (!Number.isFinite(current)) return Number.isFinite(target) ? target : 0
  if (!Number.isFinite(target) || !Number.isFinite(delta) || delta <= 0) return current
  const blend = 1 - Math.exp(-PARALLAX_SMOOTHING * Math.min(delta, 0.05))
  return current + (target - current) * blend
}

/**
 * 顔があるあいだは向きへ寄せます。
 * 見失った直後は最後の向きを保ち、待ちが過ぎてから影響だけをゆっくり抜きます。
 * 角度を先に正面へ戻すと、再検出のたびに頭が往復します。
 */
export function stepFaceFollow(
  pose: FaceFollowPose,
  target: FaceFollowAngles | null,
  delta: number,
): void {
  const dt = Math.min(Math.max(Number.isFinite(delta) ? delta : 0, 0), 0.05)
  if (target) {
    pose.lostFor = 0
    pose.weight = approach(pose.weight, 1, FACE_FOLLOW_TRACK_RATE, dt)
    pose.lookYaw = approach(pose.lookYaw, target.lookYaw, FACE_FOLLOW_TRACK_RATE, dt)
    pose.lookPitch = approach(pose.lookPitch, target.lookPitch, FACE_FOLLOW_TRACK_RATE, dt)
    pose.headYaw = approach(pose.headYaw, target.headYaw, FACE_FOLLOW_TRACK_RATE, dt)
    pose.headPitch = approach(pose.headPitch, target.headPitch, FACE_FOLLOW_TRACK_RATE, dt)
    return
  }
  pose.lostFor += dt
  if (pose.lostFor < FACE_FOLLOW_HOLD_SECONDS) return
  pose.weight = approach(pose.weight, 0, FACE_FOLLOW_RETURN_RATE, dt)
}
