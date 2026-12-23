// 奥行きの長い部屋を、寸法ではなく床の向きで置く回帰テストです。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { placeBackgroundRoom } from '../src/vrm/backgroundRoom.ts'

/** 広い床と狭い天井を持つ、高さより奥行きが長い部屋です。 */
function longRoom(floorFacesUp: boolean): THREE.Group {
  const group = new THREE.Group()
  const floorY = floorFacesUp ? 0 : 5
  const ceilingY = floorFacesUp ? 5 : 0
  const add = (y: number, span: number, facesUp: boolean) => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      -span, y, -span, span, y, -span, span, y, span, -span, y, span,
    ], 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    if (facesUp) geometry.index!.array.reverse()
    group.add(new THREE.Mesh(geometry))
  }
  add(floorY, 6, floorFacesUp)
  add(ceilingY, 1, !floorFacesUp)
  const dense = floorY
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 12 }, () => [0, dense, 0]).flat(), 3))
  group.add(new THREE.Mesh(geometry))
  return group
}

/** 配置後も、広い床の法線が上を向いているかを見ます。 */
function floorFacesUp(room: THREE.Object3D): boolean {
  room.updateWorldMatrix(true, true)
  const floor = room.children[0] as THREE.Mesh
  const position = floor.geometry.getAttribute('position')
  const index = floor.geometry.index!
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const normal = new THREE.Vector3()
  a.fromBufferAttribute(position, index.getX(0)).applyMatrix4(floor.matrixWorld)
  b.fromBufferAttribute(position, index.getX(1)).applyMatrix4(floor.matrixWorld)
  c.fromBufferAttribute(position, index.getX(2)).applyMatrix4(floor.matrixWorld)
  return normal.crossVectors(b.sub(a), c.sub(a)).y > 0
}

test('高さより奥行きが長くても、上を向いた床はひっくり返さない', () => {
  const room = longRoom(true)
  placeBackgroundRoom(room)
  const box = new THREE.Box3().setFromObject(room)
  assert.ok(Math.abs(box.min.y) < 0.001)
  assert.ok(box.max.y > 1)
  assert.equal(floorFacesUp(room), true)
})

test('奥行き十メートルを超える部屋は、最長辺を四メートルへ縮める', () => {
  const room = longRoom(true)
  placeBackgroundRoom(room)
  const box = new THREE.Box3().setFromObject(room)
  assert.ok(Math.abs(Math.max(box.max.x - box.min.x, box.max.z - box.min.z) - 4) < 0.001)
  assert.ok(Math.abs(box.max.y - 5 / 3) < 0.001)
  assert.ok(Math.abs(box.min.y) < 0.001)
})

test('水平の回転は、床を合わせたあとに重ね、床は下のままにする', () => {
  const room = longRoom(true)
  placeBackgroundRoom(room, { x: 0, y: 0, z: 0 }, 1, Math.PI / 2)
  const box = new THREE.Box3().setFromObject(room)
  const floor = room.children[0] as THREE.Mesh
  floor.updateWorldMatrix(true, true)
  const position = floor.geometry.getAttribute('position')
  const corner = new THREE.Vector3().fromBufferAttribute(position, 1).applyMatrix4(floor.matrixWorld)
  assert.ok(Math.abs(box.min.y) < 0.001)
  assert.equal(floorFacesUp(room), true)
  assert.ok(corner.z < -1)
})

test('配置の位置と倍率は、床を合わせたあとの部屋へ重ねる', () => {
  const room = longRoom(true)
  placeBackgroundRoom(room, { x: 1, y: 0.5, z: -1 }, 2)
  const box = new THREE.Box3().setFromObject(room)
  assert.ok(Math.abs(box.min.y - 0.5) < 0.001)
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x - 1) < 0.001)
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).z + 1) < 0.001)
  assert.ok(Math.abs(Math.max(box.max.x - box.min.x, box.max.z - box.min.z) - 8) < 0.001)
})

test('下を向いた床は上へ直し、足元の原点へ合わせる', () => {
  const room = longRoom(false)
  placeBackgroundRoom(room)
  const box = new THREE.Box3().setFromObject(room)
  assert.ok(Math.abs(box.min.y) < 0.001)
  assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x) < 0.001)
  assert.equal(floorFacesUp(room), true)
})

test('20万頂点の部屋も数秒で置く(O(N²)回帰防止)', () => {
  const group = new THREE.Group()
  const addGrid = (y: number, n: number, span: number, facesUp: boolean) => {
    const position: number[] = []
    for (let iz = 0; iz < n; iz += 1) {
      for (let ix = 0; ix < n; ix += 1) {
        position.push((ix / (n - 1)) * 2 * span - span, y, (iz / (n - 1)) * 2 * span - span)
      }
    }
    const index: number[] = []
    for (let iz = 0; iz < n - 1; iz += 1) {
      for (let ix = 0; ix < n - 1; ix += 1) {
        const a = iz * n + ix
        const b = a + 1
        const c = a + n
        const d = a + n + 1
        if (facesUp) index.push(a, c, b, b, c, d)
        else index.push(a, b, c, b, d, c)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    geometry.setIndex(index)
    group.add(new THREE.Mesh(geometry))
  }
  addGrid(0, 450, 2, true) // 床: 202,500頂点
  addGrid(2.6, 60, 2, false) // 天井
  const started = performance.now()
  placeBackgroundRoom(group)
  const elapsed = performance.now() - started
  const box = new THREE.Box3().setFromObject(group)
  assert.ok(Math.abs(box.min.y) < 0.001)
  assert.ok(elapsed < 2000, `配置に${Math.round(elapsed)}msかかった`)
})
