import assert from 'node:assert/strict'
import { test } from 'node:test'

import * as THREE from 'three'

import { applyDanceDelta, computeDancePose, createDance } from '../src/dance/dance.ts'

const CLOCK = { bpm: 120, offset: 0 }

test('computeDancePose returns hips offset and bone deltas', () => {
  const pose = computeDancePose(CLOCK, 0.25, -1, 1)
  assert.ok(pose.deltas.has('spine'))
  assert.ok(pose.deltas.has('head'))
  assert.ok(pose.deltas.has('leftUpperArm'))
  assert.ok(pose.deltas.has('leftIndexProximal'))
  // bpm120・energy1: beat=π/2 で lift=1 → yオフセットは -0.013
  assert.ok(Math.abs(pose.hipsOffset.y - -0.013) < 1e-9)
  assert.ok(Number.isFinite(pose.hipsOffset.x))
})

test('computeDancePose scales with energy', () => {
  const full = computeDancePose(CLOCK, 0.25, -1, 1)
  const half = computeDancePose(CLOCK, 0.25, -1, 0.5)
  assert.ok(Math.abs(half.hipsOffset.y * 2 - full.hipsOffset.y) < 1e-9)
})

test('computeDancePose is deterministic', () => {
  const a = computeDancePose(CLOCK, 3.3, -1, 0.8)
  const b = computeDancePose(CLOCK, 3.3, -1, 0.8)
  assert.deepEqual(a, b)
})

test('computeDancePose follows bpm and offset clock', () => {
  const atBeat = computeDancePose({ bpm: 120, offset: 0 }, 0.25, -1, 1)
  const shifted = computeDancePose({ bpm: 120, offset: 0.25 }, 0.5, -1, 1)
  assert.deepEqual(atBeat.hipsOffset, shifted.hipsOffset)
})

test('applyDanceDelta weight 1 equals base premultiplied local euler', () => {
  const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.2, 0.3, 'ZYX'))
  const node = { quaternion: new THREE.Quaternion() }
  const side = -1
  const x = 0.2
  const y = 0.3
  const z = 0.4
  applyDanceDelta(node, base, side, x, y, z, 1)
  const expected = base.clone().premultiply(
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-side * x, y, -side * z, 'ZYX')),
  )
  assert.ok(Math.abs(node.quaternion.dot(expected) - 1) < 1e-9)
})

test('applyDanceDelta weight 0 keeps node current rotation (idle passthrough)', () => {
  const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.2, 0.3, 'ZYX'))
  // 合成元はノード現在値(待機姿勢)なので、weight 0では現在値がそのまま残る。baseではない。
  const current = new THREE.Quaternion().setFromEuler(new THREE.Euler(9, 9, 9, 'ZYX'))
  const node = { quaternion: current.clone() }
  applyDanceDelta(node, base, -1, 0.2, 0.3, 0.4, 0)
  assert.ok(Math.abs(node.quaternion.dot(current) - 1) < 1e-9)
})

test('applyDanceDelta partial weight stays between base and target', () => {
  const base = new THREE.Quaternion()
  const node = { quaternion: new THREE.Quaternion() }
  applyDanceDelta(node, base, -1, 0.5, 0, 0, 0.5)
  const target = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0, 0, 'ZYX'))
  const dot = node.quaternion.dot(target)
  assert.ok(dot > 0.99 && dot < 1)
})

function fakeVrm() {
  const nodes: Record<string, THREE.Object3D> = {}
  const names = [
    'hips', 'spine', 'chest', 'head',
    'leftUpperLeg', 'rightUpperLeg', 'leftUpperArm', 'rightUpperArm',
    'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand',
  ]
  for (const f of ['Index', 'Middle', 'Ring', 'Little']) {
    for (const p of ['Proximal', 'Intermediate', 'Distal']) {
      names.push(`left${f}${p}`, `right${f}${p}`)
    }
  }
  for (const name of names) {
    const node = new THREE.Object3D()
    if (name === 'leftLowerArm') node.position.x = 0.2
    nodes[name] = node
  }
  const vrm = {
    meta: { metaVersion: '1' },
    humanoid: {
      getNormalizedBoneNode: (name: string) => nodes[name] ?? null,
    },
  }
  // @ts-expect-error テスト用の最小VRMモック
  return vrm
}

test('createDance writes pose to bones and reset restores', () => {
  const vrm = fakeVrm()
  const controller = createDance(vrm, CLOCK, () => 1)
  assert.ok(controller)
  const hips = vrm.humanoid.getNormalizedBoneNode('hips')
  const spine = vrm.humanoid.getNormalizedBoneNode('spine')
  const baseQuaternion = spine.quaternion.clone()
  const originY = hips.position.y
  controller.update(0.25, 1)
  assert.notEqual(spine.quaternion.dot(baseQuaternion), 1)
  assert.ok(hips.position.y < originY)
  controller.reset()
  assert.ok(Math.abs(spine.quaternion.dot(baseQuaternion) - 1) < 1e-9)
  assert.equal(hips.position.y, originY)
})

test('createDance returns null without hips', () => {
  const vrm = fakeVrm()
  vrm.humanoid.getNormalizedBoneNode = () => null
  // @ts-expect-error 型はモックより緩い
  assert.equal(createDance(vrm, CLOCK, () => 1), null)
})
