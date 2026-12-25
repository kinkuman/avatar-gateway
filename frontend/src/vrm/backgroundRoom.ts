// glTFの部屋を、アバターの足元へ床を下にして置きます。
import * as THREE from 'three'

/** 下端か上端の全面スラブで床の向きを決め、決まらなければ最密の帯の法線を見る。 */
function floorFacesUp(model: THREE.Object3D): boolean {
  const points: number[] = [];
  const faces: Array<[number, number, number, number]> = [];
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
      faces.push([(a.y + b.y + c.y) / 3, normal.y > 0 ? area : -area, normal.y / area, area])
    }
  })
  if (points.length === 0 || faces.length === 0) return true
  let low = Infinity
  let high = -Infinity
  for (const y of points) {
    if (y < low) low = y
    if (y > high) high = y
  }
  const band = Math.max(high - low, 1e-6) / 40
  // 最密の帯が床でも天井でもない部屋(天蓋付きのファンタジー部屋など)では、
  // その帯の法線符号は床の証拠にならない。そこでまず「スラブ」を探す。
  // 部屋の水平占有面積の半分以上を水平な面で覆う高さの帯があれば、
  // それは床か天井のどちらかしかない。下端で上向きなら床、上端で下向きなら天井。
  // (fantasy-sky-room.glbの実測: 下端に大理石床が占有面積の2倍≈全面積で上向き。
  //  最密の帯は中間高さの吊り装飾で、法線の正味はほぼゼロのくじ引きだった。)
  const slabBand = Math.max((high - low) / 20, 1e-6)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  model.updateWorldMatrix(true, true)
  model.traverse((object) => {
    const mesh = object as THREE.Mesh
    const position = mesh.geometry?.getAttribute('position')
    if (!mesh.isMesh || !position) return
    const v = new THREE.Vector3()
    for (let i = 0; i < position.count; i += 1) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
      if (v.x < minX) minX = v.x
      if (v.x > maxX) maxX = v.x
      if (v.z < minZ) minZ = v.z
      if (v.z > maxZ) maxZ = v.z
    }
  })
  // 水平面の面積はnormal.length()が三角形の実面積の2倍なので、占有面積の比較も2倍で揃える。
  const coverage = (center: number, up: boolean) => {
    let area = 0
    for (const [y, signed, unitY] of faces) {
      if (Math.abs(y - center) > slabBand / 2) continue
      if (up ? unitY > 0 : unitY < 0) area += Math.abs(signed)
    }
    return area / (2 * Math.max(maxX - minX, maxZ - minZ, 1e-6) ** 2)
  }
  const slabNet = (center: number) => {
    let total = 0
    for (const [y, signed] of faces) {
      if (Math.abs(y - center) <= slabBand / 2) total += signed
    }
    return total
  }
  if (coverage(low + slabBand / 2, true) >= 0.5 && slabNet(low + slabBand / 2) > 0) return true
  if (coverage(high - slabBand / 2, false) >= 0.5 && slabNet(high - slabBand / 2) < 0) return false
  // 混み合う高さの帯を、整列+スライディング窓で求める(頂点ごと全走査のO(N²)避け)。
  const sorted = Float64Array.from(points).sort()
  const counts = new Map<number, number>()
  let maxCount = -1
  let lo = 0
  let hi = 0
  for (let i = 0; i < sorted.length; i += 1) {
    if (i + 1 < sorted.length && sorted[i + 1] === sorted[i]) continue
    if (hi < i) hi = i
    while (hi + 1 < sorted.length && sorted[hi + 1] - sorted[i] <= band) hi += 1
    while (sorted[i] - sorted[lo] > band) lo += 1
    const count = hi - lo + 1
    counts.set(sorted[i], count)
    if (count > maxCount) maxCount = count
  }
  // 同点のときは元の走査順(最初の頂点)を優先する。
  let bestY = low
  for (const y of points) {
    if (counts.get(y) === maxCount) {
      bestY = y
      break
    }
  }
  const netUp = (center: number) =>
    faces
      .filter(([y]) => Math.abs(y - center) <= band)
      .reduce((total, [, area]) => total + area, 0)
  const netDown = (center: number) => -netUp(center)
  // 閉じた部屋では内側法線がすべて内側を向くため、反転モデルと正常モデルは
  // 単一の帯の法線では区別できない(下端の帯は正常なら床、反転なら天井で、どちらも上向き)。
  // そこで「床=上向きの下端の帯」と「床=下向きの最上端の帯」の面積を比べる。
  // 天井下地(梁・装飾)は床より表面積が大きくなり得るので、上回っても負けない程度で
  // 正常とみなす(図書館GLBの実測: 下端上向き38.9、上端下向き44.5、反転させるのは床が半分未満の時)。
  // 反転した直方体の閉じた部屋は法線・面積ともに正常と区別不能なので、この判定は開いたモデル(床だけの部屋等)の検出用。
  if (high - bestY <= band && netUp(low) * 2 >= netDown(high)) return true
  const facing = netUp(bestY)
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
