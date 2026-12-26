// v0.16 の曲線、全組み合わせ、姿勢、連鎖と微表情の回帰を検出します。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gesture, Idle, partners, Posture, poses, Behavior } from '../src/vrm/idle/idle.ts'
import { MicroFace } from '../src/vrm/idle/face.ts'

const noop = () => {}

test('各仕草の両端は静止し、左右の曲線は連続する', () => {
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    for (const side of [1, -1]) {
      const prev: Record<string, number[]> = {}
      for (let j = 0; j <= 1200; j++)
        gesture(id, j / 1000, side, 1, (bone, ...angles) => {
          angles.forEach((a, k) => {
            assert(Number.isFinite(a))
            if (!j || j === 1000) assert(Math.abs(a) < 1e-10)
            if (j) assert(Math.abs(prev[bone][k] - a) < 1)
          })
          prev[bone] = angles
        })
    }
})

test('選択中の仕草を繰り返さず有効な仕草だけを抽選する', () => {
  for (const fps of [15, 30, 60, 120]) {
    const idle = new Idle(() => 0.4)
    let count = 0
    for (let i = 0; i < 600 * fps; i++) {
      const before = idle.id
      idle.step(1 / fps, true, 1, () => {})
      if (!before && idle.id) {
        assert.notEqual(idle.id, idle.last)
        count++
      }
    }
    assert(count > 10 && count < 30)
  }

  const a = new Idle()
  a.enabled.clear()
  a.step(15, true, 1, () => {})
  assert.equal(a.id, 0)
  a.request(7)
  a.step(0.1, true, 1, () => {})
  assert.equal(a.id, 7)
  a.step(10, true, 1, () => {})
  a.enabled.add(5)
  for (let i = 0; i < 3; i++) {
    a.step(35, true, 1, () => {})
    assert.equal(a.id, 5)
    a.step(10, true, 1, () => {})
  }
})

test('126通りの合成を滑らかに再生し、自動選択を26組に絞る', () => {
  assert.equal(partners.flat().length, 26)
  for (let i = 1; i <= 12; i++)
    for (let j = 1; j <= 12; j++)
      if (i !== j && !(i >= 10 && j >= 10)) {
        const b = new Idle()
        b.fixed = true
        b.request(i, j)
        b.step(0, false, 1, () => {})
        assert.equal(b.id, i)
        assert.equal(b.second, j)
        assert.equal(b.delay, 0.7)
        let prev = new Map()
        for (let f = 0; f < 1000; f++) {
          const curr = new Map()
          b.step(b.duration / 1000, false, 1, (bone, ...v) => curr.set(bone, v))
          for (const bone of new Set([...prev.keys(), ...curr.keys()]))
            for (let k = 0; k < 3; k++)
              assert(Math.abs((curr.get(bone)?.[k] ?? 0) - (prev.get(bone)?.[k] ?? 0)) < 2)
          prev = curr
        }
      }
  for (const pairRate of [0, 1]) {
    const b = new Idle()
    b.pairRate = pairRate
    b.enabled.delete(8)
    for (let n = 0; n < 100; n++) {
      b.step(40, true, 1, () => {})
      assert.equal(Boolean(b.second), Boolean(pairRate))
      assert(b.id !== 8 && b.second !== 8)
      b.step(10, false, 1, () => {})
    }
  }
})

test('深呼吸の閉眼は視線動作に譲り、目が頭より先に動く', () => {
  for (const [id, second, expected] of [
    [6, 0, 1],
    [1, 6, 1],
    [6, 10, 0],
    [10, 6, 0],
    [1, 0, 0],
  ]) {
    const b = new Idle()
    b.fixed = true
    b.request(id, second)
    b.step(0, false, 1, () => {})
    assert.equal(b.breathEyes(), 0)
    b.step(2.5, false, 1, () => {})
    assert.equal(b.breathEyes(), expected)
    b.step(8, false, 1, () => {})
    assert.equal(b.breathEyes(), 0)
  }
  for (const id of [10, 11, 12]) {
    const b = new Idle()
    b.fixed = true
    b.request(id)
    b.step(0, false, 1, () => {})
    let head = 0
    b.step(0.14, false, 1, (bone, x, y) => {
      if (bone === 'head') head = Math.hypot(x, y)
    })
    assert.equal(head, 0)
    const g = b.gaze()
    assert.ok(g)
    assert(id === 10 ? g.yaw > 0.8 : id === 11 ? g.pitch < -0.6 : g.pitch > 0.8)
    b.step(1, false, 1, (bone, x, y) => {
      if (bone === 'head') head = Math.hypot(x, y)
    })
    assert(head > 8)
    b.step(5, false, 1, () => {})
    assert.equal(b.gaze(), null)
  }
})

test('6姿勢は左右の切替と仕草の割込みで跳ねない', () => {
  const st = new Posture(() => 0.5)
  st.step(10, true, 1, () => {})
  assert.equal(st.id, 0)
  st.step(0.1, false, 1, () => {})
  assert.notEqual(st.id, 0)
  st.mode = 'fixed'
  for (let i = 0; i < poses.length; i++)
    for (const d of [1, -1]) {
      st.change(i, d)
      st.step(0.35, false, 1, () => {})
      const before = JSON.stringify(st.current)
      st.change(i, -d)
      assert.equal(JSON.stringify(st.current), before)
      st.step(3, false, 1, (bone, ...xyz) => {
        assert(!/hips|Leg|Foot/.test(bone))
        assert(xyz.every(Number.isFinite))
      })
      st.step(60, false, 1, () => {})
      assert.equal(st.id, i)
    }
  st.change(-1)
  st.step(3, false, 1, () => {})
  assert.deepEqual(st.current, {})
})

test('猫背を整えた後は基本姿勢に戻り、派生の候補を持つ', () => {
  const b = new Behavior(() => 0.2),
    i = new Idle(() => 0.2),
    s = new Posture(() => 0.2)
  s.change(1)
  s.step(3, false, 1, noop)
  b.accumulate(19, 1)
  b.step(0.016, i, s, true, true, 1, noop)
  assert.equal(i.id, 1)
  assert.equal(s.id, 0)
  b.step(9, i, s, true, true, 1, noop)
  assert(b.level[0] < 0.25)
  assert(b.follow.length)
  i.enabled.clear()
  b.step(10, i, s, true, true, 1, noop)
  assert.equal(i.id, 0)
  i.enabled.add(3)
  b.step(0.1, i, s, false, true, 1, noop)
  assert.equal(i.id, 0)
  i.request(7)
  b.step(0.1, i, s, false, true, 1, noop)
  assert.equal(i.id, 7)
})

for (const fps of [15, 60, 120])
  test(fps + 'fps で1時間分の動作数と連鎖が v0.16 に一致する', () => {
    let seed = 825
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const b = new Behavior(r),
      i = new Idle(r),
      s = new Posture(r)
    let count = 0,
      links = 0,
      max = 0
    i.enabled.delete(4)
    for (let n = 0; n < fps * 3600; n++) {
      const prev = i.id
      s.step(1 / fps, !!i.id || !!b.follow.length, 1, noop)
      b.step(1 / fps, i, s, true, true, 1, noop)
      if (i.id && !prev) {
        count++
        if (b.depth) links++
        max = Math.max(max, b.depth + 1)
        assert(i.id !== 4 && i.second !== 4)
      }
      assert(b.level.every((x) => x >= 0 && x <= 1))
    }
    assert(count > 90 && links > 10 && max <= 3)
    assert.deepEqual([count, links, max], fps === 15 ? [184, 61, 3] : [182, 59, 3])
  })

test('片肘と首の個体差は開始時だけ決まり、左右反転では維持する', () => {
  let seed = 1207
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const s = new Posture(r),
    i = new Idle(r)
  let angle = 0,
    tilt = 0
  for (let n = 0; n < 100; n++) {
    s.change(4, 1)
    assert(s.elbow >= 14 && s.elbow <= 34)
    if (n) assert(Math.abs(s.elbow - angle) >= 4.39)
    angle = s.elbow
    s.change(4, -1)
    assert.equal(s.elbow, angle)
    s.change(0)
    i.request(2)
    i.step(0, false, 1, noop)
    assert(i.tilt >= 0.7 && i.tilt <= 1.25)
    if (n) assert(Math.abs(i.tilt - tilt) > 0.12)
    tilt = i.tilt
    i.step(0.2, false, 1, noop)
    assert.equal(i.tilt, tilt)
    i.step(8, false, 1, noop)
  }
  s.fixed = i.fixed = true
  s.change(4)
  i.request(2)
  i.step(0, false, 1, noop)
  assert.equal(s.elbow, 24)
  assert.equal(i.tilt, 1)
})

test('微表情が発話と感情に譲り、緩い瞬きと二重瞬きを区別する', () => {
  const faceTest = new MicroFace(() => 0.5),
    idleTest = new Idle()
  faceTest.trigger('lips')
  for (let i = 0; i < 80; i++) faceTest.step(1 / 60, idleTest)
  assert(faceTest.step(0, idleTest).aa > 0)
  assert.equal(faceTest.step(0.01, idleTest, { speaking: true }).aa, 0)
  faceTest.trigger('smile')
  for (let i = 0; i < 80; i++) faceTest.step(1 / 60, idleTest, { tag: 1 })
  assert(faceTest.step(0, idleTest, { tag: 1 }).happy < 1e-8)
  for (const k of ['slow', 'double']) {
    const f = new MicroFace()
    f.trigger(k)
    let count = 0,
      last = 0
    for (let i = 0; i < 60; i++) {
      const { blink } = f.step(0.01, idleTest)
      if (blink > 0.5 && last <= 0.5) count++
      last = blink
    }
    assert.equal(count, k === 'slow' ? 1 : 2)
  }
})
