// 顔の位置だけを MediaPipe FaceLandmarker の枠から作ります。
// 誰の顔かの判別と、カメラを見ているかの向きは、ここへ渡しません。

import type { FaceFrameBox } from './faceFollow'

export interface TrackPoint {
  x: number
  y: number
}

/** 左上を原点にした 0〜1 の点を、映像のピクセル枠へ戻します。Yは反転しません。 */
export function boxFromNormalizedLandmarks(
  landmarks: TrackPoint[],
  frameWidth: number,
  frameHeight: number,
): FaceFrameBox | null {
  if (!(frameWidth >= 1) || !(frameHeight >= 1) || landmarks.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of landmarks) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null
  return {
    x: minX * frameWidth,
    y: minY * frameHeight,
    width: (maxX - minX) * frameWidth,
    height: (maxY - minY) * frameHeight,
  }
}
