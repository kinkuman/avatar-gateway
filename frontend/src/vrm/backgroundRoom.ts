// glTFの部屋を、アバターの足元へ床を下にして置きます。
import * as THREE from 'three'

/** 頂点が最も集まる高さを床とみなし、その面が上を向いていれば真です。 */
function floorFacesUp(model: THREE.Object3D): boolean {
  const points: number[] = []
  const faces: Array<[number, number]> = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const normal = new THREE.Vector3()
  model.updateWorldMatrix(true, true)
  model.traverse((object) => {
    const mesh = object as THREE.Mesh
    const index = mesh.geometry?.index
    const position = mesh.geometry?.getAttribute('position')
    if (!mesh.isMesh || !index || !position) return
    for (let i = 0; i < position.count; i += 1) {
      points.push(a.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).y)
    }
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(position, index.getX(i)).applyMatrix4(mesh.matrixWorld)
      b.fromBufferAttribute(position, index.getX(i + 1)).applyMatrix4(mesh.matrixWorld)
      c.fromBufferAttribute(position, index.getX(i + 2)).applyMatrix4(mesh.matrixWorld)
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a))
      const area = normal.length()
      if (area === 0 || Math.abs(normal.y) / area < 0.7) continue
      faces.push([(a.y + b.y + c.y) / 3, normal.y > 0 ? 1 : -1])
    }
  })
  if (points.length === 0 || faces.length === 0) return true
  const low = Math.min(...points)
  const high = Math.max(...points)
  const band = Math.max(high - low, 1e-6) / 40
  let bestY = low
  let bestCount = -1
  for (const y of points) {
    const count = points.filter((other) => Math.abs(other - y) <= band).length
    if (count > bestCount) {
      bestCount = count
      bestY = y
    }
  }
  const facing = faces
    .filter(([y]) => Math.abs(y - bestY) <= band)
    .reduce((total, [, area]) => total + area, 0)
  return facing > 0
}

/** 床をy=0、部屋の水平方向の中央を原点へ合わせ、設定の位置、倍率、水平回転を重ねます。 */
export function placeBackgroundRoom(
  model: THREE.Object3D,
  position = { x: 0, y: 0, z: 0 },
  scale = 1,
  yaw = 0,
) {
  model.rotation.set(0, 0, 0)
  model.position.set(0, 0, 0)
  model.scale.setScalar(1)
  model.updateWorldMatrix(true, true)
  if (!floorFacesUp(model)) {
    model.rotation.x = Math.PI
    model.updateWorldMatrix(true, true)
  }
  const measured = new THREE.Box3().setFromObject(model)
  if (measured.isEmpty()) return
  const longest = Math.max(
    measured.max.x - measured.min.x,
    measured.max.y - measured.min.y,
    measured.max.z - measured.min.z,
  )
  if (longest > 4) model.scale.setScalar(4 / longest)
  model.scale.multiplyScalar(scale)
  model.rotation.y += yaw
  model.updateWorldMatrix(true, true)
  const box = new THREE.Box3().setFromObject(model)
  if (box.isEmpty()) return
  const center = box.getCenter(new THREE.Vector3())
  model.position.set(-center.x + position.x, -box.min.y + position.y, -center.z + position.z)
}
