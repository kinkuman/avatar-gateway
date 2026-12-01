import assert from 'node:assert/strict'

import { boxFromNormalizedLandmarks } from '../src/lib/faceTrack.ts'

const box = boxFromNormalizedLandmarks([
  { x: 0.25, y: 0.2 },
  { x: 0.75, y: 0.8 },
], 640, 480)
assert.ok(box)
assert.equal(box.x, 160)
assert.equal(box.y, 96)
assert.equal(box.width, 320)
assert.ok(Math.abs(box.height - 288) < 1e-9)

const lower = boxFromNormalizedLandmarks([
  { x: 0.4, y: 0.1 },
  { x: 0.6, y: 0.9 },
], 100, 100)
assert.ok(lower)
assert.ok(lower.y < 50)

assert.equal(boxFromNormalizedLandmarks([], 640, 480), null)
assert.equal(boxFromNormalizedLandmarks([{ x: 0.5, y: 0.5 }], 0, 480), null)
assert.equal(boxFromNormalizedLandmarks([{ x: Number.NaN, y: 0.5 }], 640, 480), null)

console.log('face track ok')
