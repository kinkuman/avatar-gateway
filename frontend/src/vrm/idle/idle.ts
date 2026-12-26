// Idle Motion Lab v0.16 の仕草と姿勢を、VRM0 基準の角度差分として出力します。
export type Rotate = (bone: string, x: number, y: number, z: number) => void
type Angles = Record<string, number[]>
type Random = () => number
export const names = [
  '休息',
  '姿勢を整える',
  '首をほぐす',
  '肩を回す',
  '肩をすくめる',
  '左右の肩をほぐす',
  '深呼吸',
  '手首をゆるめる',
  '指を握って開く',
  '軽く前傾する',
  '横をちらっと見る',
  '上を見上げる',
  '足元を見る',
]
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 + x * (-15 + 6 * x)))
const profiles = [
  [0, 0],
  [0.24, -0.06],
  [-0.12, 0.12],
  [0.13, 0.21],
  [0.1, 0.44],
  [0.2, 0.18],
  [-0.08, 0.14],
  [0.18, 0.2],
  [0.15, 0.05],
  [-0.1, 0.18],
  [0.36, 0.08],
]
// 加減速の山だけをずらし、動きの両端は滑らかに保ちます。
function ease(t: number, a: number, b: number, bias: number) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return smooth(u + bias * u * (1 - u))
}
// 往復とも目を先行させ、下が正の LookAt と上が正の身体で符号を分けます。
function lookMotion(id: number, t: number, side: number) {
  const seconds = lengths[id],
    r = (start: number, end: number) => smooth((t - start) / (end - start))
  const phase = (a: number, b: number, c: number, d: number) => r(a, b) * (1 - r(c, d))
  const back = id === 10 ? 0.55 : 0.61
  const head = phase(0.16 / seconds, 0.25, back + 0.05, 0.91)
  const neck = phase(0.21 / seconds, 0.29, back + 0.065, 0.95)
  const chest = phase(0.32 / seconds, 0.36, back + 0.09, 1)
  const lead = phase(0, 0.14 / seconds, back, back + 0.16 / seconds)
  const settled = 0.6 * head + 0.24 * neck + 0.16 * chest
  const eye = lead - 0.64 * settled
  const turn = side * (id === 10 ? 20 : id === 11 ? 5 : 3)
  const up = id === 10 ? -1 : id === 11 ? 19 : -24
  return { head, neck, chest, turn, up, yaw: (eye * turn) / 20, pitch: (-eye * up) / 24 }
}
// 同じ仕草で似た角度が続かないよう、開始時にだけ抽選します。
function varied(random: Random, previous = NaN) {
  const v = random()
  return Math.abs(v - previous) < 0.22 ? (v + 0.5) % 1 : v
}
// 正規化した時刻から、仕草ごとの関節の時間差と振幅を求めます。
export function gesture(
  id: number,
  t: number,
  side: number,
  strength: number,
  add: Rotate,
  styled = true,
  tiltScale = 1,
) {
  if (tiltScale !== 1) {
    const output = add
    add = (bone, x, y, z) => output(bone, x, y, bone === 'neck' || bone === 'head' ? z * tiltScale : z)
  }
  const [up, down] = profiles[styled ? Math.min(id, 10) : 0]
  const arc = (x: number, a: number, b: number, c: number, d: number) =>
    ease(x, a, b, up) * (1 - ease(x, c, d, down))
  const curve = (...args: [number, number, number, number]) => arc(t, ...args) * strength
  const lean = curve(0, 0.16, 0.17, 0.4)
  if (id === 1) {
    const settle = curve(0, 0.16, 0.18, 0.4)
    const tall = curve(0.16, 0.36, 0.59, 1)
    add('spine', -3 * settle + 4 * tall, 2 * side * settle, side * 3.6 * settle)
    add('chest', -2 * settle + 2 * curve(0.2, 0.4, 0.57, 0.97), -side * settle, side * 1.3 * settle)
    add('neck', -3 * curve(0.22, 0.42, 0.62, 1), 0, -side * 2 * settle)
    add('head', -4 * curve(0.25, 0.44, 0.51, 0.93), 0, -side * 1.8 * settle)
  }
  if (id === 2) {
    const bend = curve(0.1, 0.4, 0.62, 0.96)
    add('chest', -1.1 * bend, 0, side * 1.4 * bend)
    add('neck', -4 * curve(0.01, 0.26, 0.54, 0.91), -side * 4 * bend, side * 8 * bend)
    add(
      'head',
      -3 * curve(0.02, 0.23, 0.3, 0.75),
      side * 5 * curve(0.28, 0.61, 0.66, 1),
      side * 8 * curve(0.15, 0.43, 0.59, 1),
    )
    add(side > 0 ? 'rightShoulder' : 'leftShoulder', 0, 0, side * 3.5 * bend)
  }
  if (id === 3) {
    add('chest', -3 * lean + 4 * curve(0.22, 0.55, 0.6, 0.94), 0, 0)
    add('head', -4 * curve(0.05, 0.33, 0.46, 0.9), 0, 0)
  }
  if (id === 4) {
    add('neck', -4 * curve(0.07, 0.35, 0.52, 0.8), 0, 0)
    add('chest', 1.6 * curve(0, 0.29, 0.38, 0.8), 0, 0)
  }
  if (id === 5) {
    const shift = side * (curve(0, 0.18, 0.28, 0.48) - curve(0.46, 0.65, 0.77, 0.98))
    const tilt = side * (curve(0.06, 0.24, 0.31, 0.51) - curve(0.53, 0.72, 0.8, 1))
    add('chest', 0, 5 * shift, -3 * shift)
    add('neck', -2 * Math.abs(tilt), -3 * tilt, -4 * tilt)
    add('head', -1.5 * Math.abs(tilt), -4 * tilt, -5 * tilt)
  }
  if (id === 6) {
    const inhale = curve(0, 0.37, 0.43, 0.94)
    const exhale = curve(0.46, 0.78, 0.82, 1)
    add('spine', 0.65 * inhale, 0, 0)
    add('chest', 4.4 * inhale - 2 * exhale, 0, 0)
    add('neck', 1.5 * curve(0.03, 0.36, 0.41, 0.75), 0, 0)
    add('head', 5 * curve(0.07, 0.4, 0.45, 0.78) - 3 * exhale, 0, 0)
  }
  if (id === 9) {
    const forward = curve(0, 0.39, 0.53, 0.89)
    add('spine', -5 * forward + 1.1 * curve(0.68, 0.88, 0.9, 1), 0, 0)
    add('chest', -3 * curve(0.04, 0.38, 0.5, 0.94), 0, side * 2 * forward)
    add('neck', 3 * curve(0.12, 0.41, 0.55, 0.98), 0, 0)
    add('head', -3 * curve(0.02, 0.27, 0.37, 0.71), 0, 0)
  }
  if (id >= 10) {
    const g = lookMotion(id, t, side)
    for (const [name, k, w] of [
      ['head', g.head, 0.6],
      ['neck', g.neck, 0.24],
      ['chest', g.chest, 0.16],
    ] as const)
      add(
        name,
        strength * g.up * k * w,
        strength * g.turn * k * w,
        name === 'head' ? side * 1.6 * k * strength : 0,
      )
  }
  for (const s of [1, -1]) {
    const arm = s === 1 ? 'left' : 'right'
    const u = t - (s === side ? 0 : 0.036)
    const wave = (...args: [number, number, number, number]) => arc(u, ...args) * strength
    if (id === 3) {
      const forward = wave(0, 0.21, 0.22, 0.48) - wave(0.33, 0.6, 0.61, 0.94)
      const lift = wave(0.09, 0.38, 0.4, 0.76)
      const spread = wave(0.18, 0.47, 0.53, 0.91)
      const follow = wave(0.05, 0.29, 0.3, 0.55) - 0.65 * wave(0.45, 0.68, 0.69, 0.96)
      add(arm + 'Shoulder', 0, -s * 16 * forward, -s * 8 * lift)
      add(arm + 'UpperArm', 3 * forward, -s * 7 * follow, s * (7 * lift - 12 * spread))
      add(arm + 'LowerArm', 0, -s * 13 * wave(0.09, 0.4, 0.48, 0.89), 0)
    }
    if (id === 4) {
      const lift = 14 * curve(0.02, 0.31, 0.52, 0.72) - 1.8 * curve(0.63, 0.74, 0.75, 0.98)
      add(arm + 'Shoulder', 0, -s * 0.11 * lift, -s * lift)
      add(arm + 'UpperArm', 0, 0, s * 0.94 * lift)
      add(arm + 'LowerArm', 0, -s * 0.18 * lift, 0)
    }
    if (id === 5) {
      const phase = t - (s === side ? 0 : 0.465)
      const lift = strength * arc(phase, 0.015, 0.175, 0.275, 0.435)
      const release = strength * arc(phase, 0.31, 0.435, 0.45, 0.535)
      const rest = strength * arc(t - (s === side ? 0.465 : 0), 0, 0.17, 0.29, 0.48)
      const elbow = strength * arc(phase, 0.06, 0.225, 0.3, 0.51)
      add(arm + 'Shoulder', 0, -s * 5 * lift, -s * (17 * lift - 3 * rest - 2 * release))
      add(arm + 'UpperArm', 0, -s * 3 * elbow, s * (15 * lift - 3 * rest - 2 * release))
      add(arm + 'LowerArm', 0, -s * 8 * elbow, 0)
    }
    if (id === 1) {
      const square = wave(0.19, 0.39, 0.55, 0.96)
      add(arm + 'Shoulder', 0, s * 5 * square, s * 2 * square)
      add(arm + 'UpperArm', 0, 0, -s * 2 * square)
    }
    if (id === 6) {
      const open = curve(0.04, 0.38, 0.43, 0.9)
      const lift = 7 * open - 2 * curve(0.58, 0.8, 0.83, 1)
      add(arm + 'Shoulder', 0, s * 7 * open, -s * lift)
      add(arm + 'UpperArm', 0, s * 2 * open, s * (lift - 6 * curve(0.08, 0.41, 0.46, 0.94)))
      add(arm + 'LowerArm', 0, -s * 3 * open, 0)
    }
    if ((id === 7 || id === 8) && s === side) {
      const prep = wave(0, 0.24, 0.7, 1)
      add(arm + 'UpperArm', 0, -s * 5 * prep, -s * 4 * prep)
      add(arm + 'LowerArm', 0, -s * (id === 7 ? 18 : 11) * prep, 0)
      if (id === 7) {
        const flick =
          wave(0.14, 0.29, 0.3, 0.48) -
          0.78 * wave(0.32, 0.49, 0.5, 0.68) +
          0.38 * wave(0.55, 0.68, 0.69, 0.89)
        add(arm + 'Hand', 0, s * 13 * flick, s * 7 * wave(0.2, 0.39, 0.43, 0.76))
      } else {
        for (const [i, f] of ['Little', 'Ring', 'Middle', 'Index'].entries()) {
          const close = strength * arc(t - i * 0.032, 0.07, 0.31, 0.42, 0.7)
          const open = strength * arc(t + i * 0.018, 0.53, 0.75, 0.79, 0.98)
          for (const [j, k] of [
            ['Proximal', 24],
            ['Intermediate', 30],
            ['Distal', 15],
          ] as const)
            add(arm + f + j, 0, 0, s * k * (close - 0.32 * open))
        }
      }
    }
    if (id === 9) add(arm + 'UpperArm', 0, -s * 7 * wave(0.05, 0.41, 0.56, 0.94), 0)
  }
}
// 仕草の間にもゆっくり姿勢を変えます。
export function resting(t: number, weight: number, add: Rotate) {
  const phase = Math.sin(0.169 * t) + 0.42 * Math.sin(0.293 * t)
  const shift = phase * weight
  const slouch = weight * (0.5 - 0.5 * Math.cos(0.215 * t + 0.65 * Math.sin(0.16 * t)))
  add('spine', -1.6 * slouch, 0, 0.9 * shift)
  add('chest', -1.8 * slouch, 1.4 * shift, 0.5 * shift)
  add('neck', 1.8 * slouch, 0, -0.7 * shift)
  for (const s of [1, -1]) {
    const arm = s === 1 ? 'left' : 'right'
    add(arm + 'Shoulder', 0, -s * 2 * slouch, 1.6 * shift)
    add(arm + 'UpperArm', 0, 0, -1.2 * shift)
    add(arm + 'LowerArm', 0, -s * weight * (2 + 2 * Math.sin(0.27 * t + s)), 0)
  }
}
export const partners = [
  [],
  [7, 8, 10, 11],
  [6, 7, 8],
  [8, 10],
  [8, 10],
  [8],
  [7, 8, 10],
  [8, 9, 10, 11, 12],
  [9, 10, 11, 12],
  [10, 12],
  [],
  [],
  [],
]
const lengths = [0, 4.5, 5.6, 3.6, 2.6, 5.8, 6.4, 3.1, 3.7, 5.2, 3.3, 4.6, 4.1]
// 主動作と副動作の時計を共有し、重なる軸だけを減衰します。
export class Idle {
  enabled: Set<number>
  tiltHistory: Map<number, number>
  random: Random
  styled: boolean
  fixed: boolean
  // 顔追跡時も併演中の腕や肩は残し、視線に伴う動作だけを弱めます。
  gazeWeight = 1
  activeStyle = true
  id: number
  second: number
  next: number
  time: number
  last: number
  pending: number
  pendingSecond: number
  pairRate: number
  tilt = 1
  secondaryTilt = 1
  primaryDuration = 0
  secondaryDuration = 0
  duration = 0
  side = 1
  secondarySide = 1
  scale = 1
  secondaryScale = 1
  delay = 0
  // モデルごとに抽選履歴を独立させます。
  constructor(random = Math.random) {
    this.enabled = new Set(names.slice(1).map((_, i) => i + 1))
    this.tiltHistory = new Map()
    this.random = random
    this.styled = true
    this.fixed = false
    this.id = 0
    this.second = 0
    this.next = 6
    this.time = 0
    this.last = 0
    this.pending = 0
    this.pendingSecond = 0
    this.pairRate = 0.55
  }
  // 同時に異なる方向を注視する組み合わせを除きます。
  request(id: number, second = 0) {
    if (!lengths[id]) return
    this.pending = id
    this.pendingSecond = lengths[second] && second !== id && !(id >= 10 && second >= 10) ? second : 0
  }
  // 一回の仕草の間は左右・角度・尺を固定します。
  start() {
    const pool = [...this.enabled].filter((i) => i !== this.last || this.enabled.size === 1)
    if (!this.pending && !pool.length) return
    const pick = (list: number[]) => list[Math.floor(this.random() * list.length)]
    const matches = (i: number) =>
      [...this.enabled].filter((j) => partners[i].includes(j) || partners[j].includes(i))
    const paired = !this.pending && this.random() < this.pairRate ? pool.filter((i) => matches(i).length) : []
    this.id = this.pending || pick(paired.length ? paired : pool)
    this.second = this.pendingSecond || (paired.length ? pick(matches(this.id)) : 0)
    this.pending = this.pendingSecond = 0
    this.time = 0
    this.activeStyle = this.styled
    const r = this.fixed ? () => 0.5 : this.random
    const tiltFor = (id: number) => {
      if (this.fixed || !id || id >= 10) return 1
      const sample = varied(this.random, this.tiltHistory.get(id))
      this.tiltHistory.set(id, sample)
      return 0.7 + 0.55 * sample
    }
    this.tilt = tiltFor(this.id)
    this.secondaryTilt = tiltFor(this.second)
    this.primaryDuration = lengths[this.id] * (0.91 + 0.18 * r())
    this.side = r() < 0.5 ? -1 : 1
    this.scale = 0.94 + 0.06 * r()
    this.duration = this.primaryDuration
    if (this.second) {
      this.delay = 0.3 + 0.8 * r()
      this.secondaryDuration = lengths[this.second] * (0.91 + 0.18 * r())
      this.secondaryScale = 0.65 + 0.2 * r()
      this.secondarySide = r() < 0.5 ? -1 : 1
      if ([7, 8].includes(this.id) && [7, 8].includes(this.second)) this.secondarySide = -this.side
      this.duration = Math.max(this.duration, this.delay + this.secondaryDuration)
    }
  }
  // 眼球の可動域に対する割合を返します。
  gaze() {
    const primary = this.id >= 10
    if (!primary && this.second < 10) return null
    const t = primary ? this.time / this.primaryDuration : (this.time - this.delay) / this.secondaryDuration
    if (t < 0 || t > 1) return null
    const g = lookMotion(primary ? this.id : this.second, t, primary ? this.side : this.secondarySide)
    const w = primary ? this.scale : this.secondaryScale
    return { yaw: g.yaw * w, pitch: g.pitch * w }
  }
  // 副動作の開始遅延を含めて呼吸の進み具合を返します。
  breathPhase() {
    if (this.id === 6) return this.time / this.primaryDuration
    if (this.second === 6) return (this.time - this.delay) / this.secondaryDuration
    return -1
  }
  // 視線を送っている間は深呼吸でも目を開けます。
  breathEyes() {
    if (this.id >= 10 || this.second >= 10) return 0
    const t = this.breathPhase()
    return smooth((t - 0.13) / 0.1) * (1 - smooth((t - 0.53) / 0.14))
  }
  // 副動作の同軸成分だけを主動作の強さに応じて弱めます。
  step(dt: number, auto: boolean, intensity: number, add: Rotate) {
    this.time += dt
    if (this.id && this.time >= this.duration) {
      this.last = this.id
      this.id = this.second = 0
      this.time = 0
      this.next = 10 + this.random() * 22
    }
    if (!this.id && (this.pending || (auto && this.time >= this.next))) this.start()
    if (!this.id) return
    if (!this.second) {
      gesture(
        this.id,
        this.time / this.duration,
        this.side,
        this.scale * intensity * (this.id >= 10 ? this.gazeWeight : 1),
        add,
        this.activeStyle,
        this.tilt,
      )
      return
    }
    const main = new Map<string, [number, number, number]>()
    if (this.time < this.primaryDuration)
      gesture(
        this.id,
        this.time / this.primaryDuration,
        this.side,
        this.scale * intensity * (this.id >= 10 ? this.gazeWeight : 1),
        (bone, ...xyz) => main.set(bone, xyz),
        this.activeStyle,
        this.tilt,
      )
    const u = (this.time - this.delay) / this.secondaryDuration
    if (u >= 0 && u < 1)
      gesture(
        this.second,
        u,
        this.secondarySide,
        this.secondaryScale * intensity * (this.second >= 10 ? this.gazeWeight : 1),
        (bone, ...xyz) => {
          const base = main.get(bone)
          if (!base) {
            main.set(bone, xyz)
            return
          }
          for (let k = 0; k < 3; k++) base[k] += xyz[k] / (1 + Math.abs(base[k]) / 4)
        },
        this.activeStyle,
        this.secondaryTilt,
      )
    for (const [bone, xyz] of main) add(bone, ...xyz)
  }
}

export const poses = ['楽に立つ', '少し猫背', '胸を張る', '片肩を下げる', '片肘を曲げる', '斜めに構える']
// 腰と脚を接地処理に任せ、上半身の基準姿勢だけを作ります。
function offsets(id: number, d: number, elbow = 24) {
  const out: Angles = {}
  const put: Rotate = (bone, x, y, z) => {
    out[bone] = [x, y, z]
  }
  if (id === 0) {
    put('spine', -1, 0, 0)
    put('neck', 1, 0, 0)
  } else if (id === 1) {
    put('spine', -4, 0, 0)
    put('chest', -5, 0, 0)
    put('neck', 3, 0, 0)
    put('head', 2, 0, 0)
  } else if (id === 2) {
    put('spine', 2, 0, 0)
    put('chest', 3, 0, 0)
    put('neck', -3, 0, 0)
    put('head', -2, 0, 0)
  } else if (id === 3) {
    put('spine', -1, 0, 2.3 * d)
    put('chest', 0, 2 * d, 1.6 * d)
    put('neck', 0, 0, -2.6 * d)
  } else if (id === 4) {
    put('chest', 0, 2 * d, 0)
  } else if (id === 5) {
    put('spine', 0, 6 * d, 0)
    put('chest', 0, 8 * d, 0)
    put('neck', 0, -5 * d, 0)
    put('head', 0, -7 * d, 0)
  }
  for (const s of [1, -1]) {
    const a = s === 1 ? 'left' : 'right'
    if (id === 0) {
      put(a + 'Shoulder', 0, 0, 2 * s)
      put(a + 'UpperArm', 0, 0, -2 * s)
      put(a + 'LowerArm', 0, -4 * s, 0)
    } else if (id === 1) {
      put(a + 'Shoulder', 0, -7 * s, 2 * s)
      put(a + 'UpperArm', 0, -5 * s, -2 * s)
    } else if (id === 2) {
      put(a + 'Shoulder', 0, 6 * s, s)
      put(a + 'UpperArm', 0, 3 * s, -s)
    } else if (id === 3) {
      const drop = s === d ? 7 : -1
      put(a + 'Shoulder', 0, -2 * s, s * drop)
      put(a + 'UpperArm', 0, 0, -s * drop - 3 * d)
    } else if (id === 4 && s === d) {
      put(a + 'UpperArm', 0, -3 * s, -2 * s)
      put(a + 'LowerArm', 0, -elbow * s, 0)
      put(a + 'Hand', 0, 4 * s, 0)
    } else if (id === 5) {
      put(a + 'LowerArm', 0, -s * (s === d ? 7 : 2), 0)
    }
  }
  return out
}
// 仕草の前後で維持する基本姿勢を管理します。
export class Posture {
  random: Random
  id: number
  side: number
  time: number
  duration: number
  fixed: boolean
  elbow: number
  elbowSample?: number
  current: Angles
  from: Angles = {}
  to: Angles = {}
  keys: string[] = []
  next: number
  mode: string
  // 最初は力を抜いた立位から始めます。
  constructor(random = Math.random) {
    this.random = random
    this.id = 0
    this.side = 1
    this.time = 0
    this.duration = 0
    this.fixed = false
    this.elbow = 24
    this.current = offsets(0, 1)
    this.next = 7
    this.mode = 'auto'
  }
  // 左右反転時は同じ肘の角度を保ちます。
  change(id: number, side = 1, seconds = 2.2) {
    if (id === 4) {
      if (this.fixed) this.elbow = 24
      else if (this.id !== 4 || side === this.side) {
        this.elbowSample = varied(this.random, this.elbowSample)
        this.elbow = 14 + 20 * this.elbowSample
      }
    }
    this.from = this.current
    this.to = offsets(id, side, this.elbow)
    this.keys = [...new Set([...Object.keys(this.from), ...Object.keys(this.to)])]
    this.time = 0
    this.duration = seconds
    this.id = id
    this.side = side
    this.next = 18 + 20 * this.random()
  }
  // 現在と異なる姿勢に移ります。
  advance(manual = false) {
    const id = (this.id + 1 + Math.floor(this.random() * (poses.length - 1))) % poses.length
    this.change(id, this.random() < 0.5 ? 1 : -1, manual ? 2.2 : 3 + 3 * this.random())
  }
  // 背骨から頭へ少しずつ遅らせて補間します。
  step(dt: number, busy: boolean, weight: number, add: Rotate) {
    if (this.time < this.duration) {
      this.time = Math.min(this.duration, this.time + dt)
      const t = this.time / this.duration
      this.current = {}
      for (const bone of this.keys) {
        const lag = bone === 'spine' ? 0 : bone === 'chest' ? 0.05 : bone === 'head' ? 0.18 : 0.12
        const u = smooth((t - lag) / (1 - lag))
        const a = this.from[bone] || [0, 0, 0],
          b = this.to[bone] || [0, 0, 0]
        this.current[bone] = a.map((v, i) => v + (b[i] - v) * u)
      }
      if (this.time >= this.duration) this.current = this.to
    } else if (this.mode === 'auto') {
      this.next -= dt
      if (this.next <= 0 && !busy) this.advance()
    }
    for (const [name, [x, y, z]] of Object.entries(this.current))
      add(name, x * weight, y * weight, z * weight)
  }
}

const group = [-1, 0, 2, 1, 1, 1, 0, 3, 3, 0, 3, 3, 3]
const links = [[], [3, 5, 6], [4, 6], [6], [2, 6], [6], [1], [8], [7, 10], [1], [8], [6], [1]]
// 身体状態は仕草の抽選だけに使い、感情タグには反映しません。
export class Behavior {
  random: Random
  level: number[]
  follow: number[]
  depth: number
  recent: number[]
  running: boolean
  // 身体状態と直前の動作履歴を初期化します。
  constructor(random = Math.random) {
    this.random = random
    this.level = [0.08, 0.18, 0.12, 0.13]
    this.follow = []
    this.depth = 0
    this.recent = []
    this.running = false
  }
  // 姿勢の持続時間に応じて選択確率を変えます。
  accumulate(dt: number, pose: number) {
    const rates = [
      pose === 1 ? 0.041 : 0.003,
      pose === 3 || pose === 4 ? 0.026 : pose === 1 ? 0.016 : 0.008,
      pose === 5 ? 0.025 : pose === 1 ? 0.017 : 0.007,
      0.011,
    ]
    for (let i = 0; i < 4; i++) this.level[i] = Math.min(1, this.level[i] + dt * rates[i])
  }
  // 直前にほぐした部位の選択頻度を下げます。
  relieve(id: number, w: number) {
    const k = group[id]
    this.level[k] *= 1 - w * (id === 9 ? 0.12 : id === 6 ? 0.44 : 0.84)
    if (id === 6) this.level[1] *= 1 - 0.28 * w
    if (id === 9) this.level[0] = Math.min(1, this.level[0] + 0.23 * w)
    if (id === 12) this.level[2] = Math.min(1, this.level[2] + 0.12 * w)
  }
  // 同じ動作の連続を避けて候補から選びます。
  choose(pool: number[]) {
    const weights = pool.map((id) => {
      const k = group[id]
      const bonus = id === 1 ? 2.5 : id === 9 ? 0.22 : 1
      return (0.08 + bonus * this.level[k] ** 3) * (this.recent.includes(id) ? 0.12 : 1)
    })
    let x = this.random() * weights.reduce((a, b) => a + b, 0)
    return pool.find((id, i) => (x -= weights[i]) <= 0) ?? pool[pool.length - 1]
  }
  // 連続動作と自動合成の組み合わせを決めます。
  schedule(idle: Idle, pose: number) {
    const available = [...idle.enabled]
    const pool = available.filter((i) => available.length === 1 || i !== idle.last)
    if (!pool.length) return
    const options = this.follow.filter((i) => pool.includes(i))
    const linked = options.length > 0
    const straighten = !linked && pose === 1 && this.level[0] > 0.73 && pool.includes(1)
    const primary = straighten ? 1 : this.choose(linked ? options : pool)
    const matches = available.filter((i) => partners[primary].includes(i) || partners[i].includes(primary))
    const secondary = matches.length && this.random() < idle.pairRate ? this.choose(matches) : 0
    this.depth = linked ? this.depth + 1 : 0
    this.follow = []
    idle.request(primary, secondary)
  }
  // 派生は二回までとし、姿勢を整えた後は立位を保ちます。
  finish(id: number, second: number, idle: Idle, stance: Posture, auto: boolean) {
    this.relieve(id, 1)
    if (second) this.relieve(second, 0.55)
    this.recent = [id, second]
    const candidates = links[id].filter((i) => idle.enabled.has(i) && i !== second)
    const chance = id === 1 ? 0.67 : id === 6 ? 0.12 : 0.44
    this.follow = auto && this.depth < 2 && candidates.length && this.random() < chance ? candidates : []
    if (this.follow.length) idle.next = 1.6 + this.random() * 2.8
    if (auto && stance.mode === 'auto' && stance.time >= stance.duration) {
      if (id === 1 || second === 1 || id === 6 || ((id === 3 || id === 5) && stance.id === 3)) {
        if (stance.id !== 0) stance.change(0, 1, 3.2)
        else stance.next = 18 + this.random() * 15
      }
    }
  }
  // 仕草の時計はここから一度だけ進めます。
  step(
    dt: number,
    idle: Idle,
    stance: Posture,
    auto: boolean,
    enabled: boolean,
    gain: number,
    add: Rotate,
    poseGain = 1,
  ) {
    const before = idle.id,
      second = idle.second
    if (!enabled) {
      this.follow = []
      this.depth = 0
      this.running = false
      idle.step(dt, auto, gain, add)
      return
    }
    if (!auto || idle.pending) this.follow = []
    if (
      auto &&
      poseGain > 0.2 &&
      stance.id === 1 &&
      this.level[0] > 0.73 &&
      !before &&
      idle.enabled.has(1) &&
      idle.last !== 1
    )
      idle.next = Math.min(idle.next, idle.time)
    const stable = stance.time >= stance.duration
    const pose = stable && poseGain > 0.2 ? stance.id : 0
    this.accumulate(dt, pose)
    const manual = !!idle.pending
    if (!before && !manual && auto && stable && idle.time + dt >= idle.next) this.schedule(idle, pose)
    idle.step(dt, false, gain, add)
    if (before && (!idle.id || manual)) {
      if (this.running) this.finish(before, second, idle, stance, auto && !manual)
      this.running = false
    }
    if (idle.id && (!before || manual)) {
      this.running = true
      if (manual) this.depth = 0
      if (auto && !manual && stance.mode === 'auto' && stance.id === 1 && idle.id === 1)
        stance.change(0, 1, 2.1)
    }
  }
}
