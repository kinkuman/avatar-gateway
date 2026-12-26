// VRM 本体との合成を、再配布用モデルやカメラの要らない小さな立位骨格で検証します。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Object3D, Quaternion, Vector3 } from 'three'
import { createServer } from 'vite'

// 本体と同じ拡張子省略の import を解決し、HTTP を待ち受けずにテストします。
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { VrmRuntime } = await vite.ssrLoadModule('/src/vrm/VrmRuntime.ts')
const { defaultAvatarMotion } = await vite.ssrLoadModule('/src/config/avatar.ts')
await vite.close()

/** 指のないモデルと大文字の表情名でも動作する骨格を作ります。 */
function fixture(version = '1', legacy = false, partial = false) {
  const scene = new Object3D()
  if (version === '0') scene.rotation.y = Math.PI
  const bones: Record<string, Object3D> = {}
  const add = (name: string, parent: Object3D, x = 0, y = 0, z = 0) => {
    const node = (bones[name] = new Object3D())
    node.position.set(x, y, z)
    parent.add(node)
    return node
  }
  const hip = add('hips', scene, 0, 1)
  const spine = add('spine', hip, 0, 0.2)
  const chest = add('chest', spine, 0, 0.2)
  add('head', add('neck', chest, 0, 0.1), 0, 0.1)
  for (const side of ['left', 'right']) {
    const thigh = add(side + 'UpperLeg', hip, side === 'left' ? 0.1 : -0.1)
    const shin = add(side + 'LowerLeg', thigh, 0, -0.45)
    if (!partial) add(side + 'Toes', add(side + 'Foot', shin, 0, -0.45), 0, 0, 0.12)
  }
  const expressions = ['AA', 'Happy', 'Relaxed', 'BlinkLeft', 'BlinkRight', 'Angry', 'Surprised'].map(
    (expressionName) => ({ expressionName, isBinary: expressionName === 'Surprised' }),
  )
  const values: Record<string, number> = {}
  const looks = partial ? null : { applier: {}, yaw: 0, pitch: 0 }
  const vrm = {
    scene,
    meta: { metaVersion: version },
    humanoid: { getNormalizedBoneNode: (name: string) => bones[name] ?? null },
    lookAt: looks,
    expressionManager: {
      expressions,
      getExpression: (key: string) => expressions.find((e) => e.expressionName === key) ?? null,
      setValue: (key: string, v: number) => {
        assert.ok(Number.isFinite(v))
        values[key] = v
      },
    },
    update: () => {
      scene.updateMatrixWorld(true)
    },
  }
  const runtime = new VrmRuntime(vrm, defaultAvatarMotion, !legacy)
  let time = 0
  const tick = (count = 1, delta = 1 / 60) => {
    for (let i = 0; i < count; i++) {
      runtime.preparePrimaryMotionEvaluation()
      runtime.update(delta, (time += delta))
    }
  }
  return { runtime, bones, scene, hip, values, looks, tick }
}

for (const version of ['0', '1']) {
  test('VRM' + version + ' は再配置、タッチと重心移動中も足とつま先が接地する', () => {
    const { scene, bones, runtime, tick, hip } = fixture(version)
    const feet = Object.entries(bones)
      .filter(([name]) => /Foot|Toes/.test(name))
      .map(([, node]) => ({
        node,
        p: scene.worldToLocal(node.getWorldPosition(new Vector3())),
        q: node.getWorldQuaternion(new Quaternion()),
      }))
    let min = 0,
      max = 0
    for (let i = 0; i < 2400; i++) {
      if (i === 350) {
        scene.position.set(1, 2, 3)
        runtime.applyTouchRecoil('head', 'head', 0.5)
        runtime.beginTouchFollow('hips', 'hips')
        runtime.updateTouchFollow(40, 20)
      }
      if (i === 420) runtime.endTouchFollow()
      tick()
      min = Math.min(min, hip.position.x)
      max = Math.max(max, hip.position.x)
      for (const { node, p, q } of feet) {
        assert.ok(scene.worldToLocal(node.getWorldPosition(new Vector3())).distanceTo(p) < 1e-6)
        assert.ok(node.getWorldQuaternion(new Quaternion()).angleTo(q) < 1e-6)
      }
    }
    assert.ok(min < -0.01 && max > 0.01)
  })
}

test('主動作が腰と脚を引き継ぎ、解除後に予約と途中の仕草を再開しない', () => {
  for (const kind of ['pose', 'animation']) {
    const { runtime: r, tick, hip, bones } = fixture()
    tick(430)
    assert.ok(r.idle.idle.id)
    const pos = new Vector3(0.2, 0.85, 0.12),
      rot = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4)
    r.setPrimaryMotionKind(kind)
    r.setPrimaryMotionWeight(1)
    r.setStaticPrimaryPose({
      positions: new Map([['hips', pos]]),
      rotations: new Map([['leftUpperLeg', rot]]),
    })
    tick(240)
    assert.ok(hip.position.equals(pos))
    assert.ok(bones.leftUpperLeg.quaternion.angleTo(rot) < 1e-6)
    r.setPrimaryMotionWeight(0)
    r.setStaticPrimaryPose(null)
    r.setPrimaryMotionKind(null)
    tick(60)
    assert.equal(r.idle.idle.id, 0)
    assert.equal(r.idle.idle.pending, 0)
    assert.equal(hip.position.x, 0)
  }
})

test('ダンスの中心に曲読込時の腰の偏りが混ざらない', () => {
  const { runtime: r, hip, tick } = fixture()
  tick(380)
  assert.ok(Math.abs(hip.position.x) > 0.01)
  r.attachDance({
    version: 2,
    duration: 30,
    bpm: 120,
    offset: 0,
    sections: [],
    mouth: { fps: 1, values: [0] },
    blink: { times: [] },
    happy: { windows: [] },
  })
  r.playDance()
  tick(300)
  assert.equal(r.idle.gain, 0)
  assert.ok(Math.abs(hip.position.x) < 0.00001)
  r.stopDance()
  tick(300)
  assert.equal(r.idle.gain, 1)
})

test('視線の先行、追跡の開始、見失いと再捕捉で古い視線を残さない', () => {
  const { runtime: r, tick, looks } = fixture()
  r.idle.idle.request(10, 8)
  tick(10)
  assert.ok(Math.abs(looks!.yaw) > 30)
  const target = { lookYaw: 11, lookPitch: 2, headYaw: 6, headPitch: 1 }
  r.setFaceFollow(target)
  tick(100)
  assert.ok(Math.abs(looks!.yaw - 11) < 0.01)
  r.setFaceFollow(null)
  tick(130)
  assert.ok(looks!.yaw > 9)
  r.setFaceFollow({ ...target, lookYaw: -8 })
  tick(120)
  assert.ok(Math.abs(looks!.yaw + 8) < 0.01)
})

test('深呼吸中の閉眼と微表情より感情指定、瞬き抑制、発話を優先する', () => {
  const { runtime: r, tick, values } = fixture()
  r.idle.idle.request(6)
  tick(160)
  assert.equal(values.BlinkLeft, 1)
  assert.equal(values.BlinkRight, 1)
  assert.ok(values.Relaxed > 0)
  r.setSuppressBlinkDuringExpression(true)
  r.setInputs('idle', null, 'shy')
  tick()
  assert.equal(values.BlinkLeft, 0)
  assert.equal(values.Relaxed, 0)
  assert.ok(values.Happy > 0)
  r.setInputs('speaking', null, 'neutral')
  tick(60)
  assert.equal(values.AA, 0)
  r.setInputs(
    'speaking',
    { getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.75) },
    'neutral',
  )
  tick()
  assert.ok(values.AA > 0.1)
  r.setInputs('idle', null, 'neutral')
  tick(200)
  assert.equal(values.AA, 0)
})

test('脚と LookAt がなくても上半身を継続し、休止時間を一括消化しない', () => {
  const { runtime: r, tick, bones, values } = fixture('1', false, true)
  r.idle.idle.request(11)
  tick()
  tick(1, 30)
  assert.equal(r.idle.idle.time, 0.05)
  tick(80)
  assert.ok(Math.abs(bones.head.rotation.x) > 0.05)
  assert.equal(values.Surprised, 0)
})

test('従来モードでは待機用の腰移動や表情値が残らない', () => {
  const { runtime: r, tick, hip, values } = fixture('0', true)
  tick(900)
  assert.equal(r.idle, undefined)
  assert.equal(hip.position.x, 0)
  assert.equal(values.AA, 0)
  assert.equal(values.Relaxed, 0)
})

test('頭と胸のタッチと撫でを待機中にも反映し、離すと反応が収まる', () => {
  for (const part of ['head', 'chest']) {
    const a = fixture(),
      b = fixture()
    a.tick(400)
    b.tick(400)
    a.runtime.applyTouchRecoil(part, part, 0.8)
    a.tick(4)
    b.tick(4)
    // 頭の反動は首や背骨から伝わるため、親の回転を含む画面上の向きで比べます。
    const difference = () => a.bones[part].getWorldQuaternion(new Quaternion())
      .angleTo(b.bones[part].getWorldQuaternion(new Quaternion()))
    assert.ok(difference() > 0.001)
    a.runtime.beginTouchFollow(part, part)
    a.runtime.updateTouchFollow(80, 70)
    a.tick(100)
    b.tick(100)
    assert.ok(difference() > 0.01)
    a.runtime.endTouchFollow()
    a.tick(200)
    b.tick(200)
    assert.ok(difference() < 0.0001)
  }
})
