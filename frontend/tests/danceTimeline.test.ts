import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  blinkAt,
  energyAt,
  happyAt,
  mouthAt,
  parseDanceTimeline,
} from '../src/dance/timeline.ts'

const VALID = {
  version: 2,
  duration: 100,
  bpm: 92.5,
  offset: 6,
  sections: [
    { start: 0, end: 69, energy: 0.82 },
    { start: 69, end: 90, energy: 1.25 },
    { start: 90, end: 100, energy: 0.82 },
  ],
  mouth: { fps: 24, values: new Array(2400).fill(0).map((_, i) => (i % 24) / 24) },
  blink: { times: [10, 20.5] },
  happy: { windows: [{ start: 69, end: 90 }] },
  source: { track_id: 'abc', suffix: '.mp3' },
}

function validTimeline() {
  return parseDanceTimeline(JSON.parse(JSON.stringify(VALID)))
}

test('parseDanceTimeline accepts server schema', () => {
  const timeline = validTimeline()
  assert.ok(timeline)
  assert.equal(timeline.bpm, 92.5)
  assert.equal(timeline.sections.length, 3)
  assert.equal(timeline.mouth.values.length, 2400)
})

test('parseDanceTimeline rejects bad payloads', () => {
  assert.equal(parseDanceTimeline(null), null)
  assert.equal(parseDanceTimeline({ ...VALID, version: 3 }), null)
  assert.equal(parseDanceTimeline({ ...VALID, bpm: 0 }), null)
  assert.equal(parseDanceTimeline({ ...VALID, duration: -1 }), null)
  const noMouth = { ...VALID, mouth: { fps: 24, values: [] } }
  assert.equal(parseDanceTimeline(noMouth), null)
  assert.equal(parseDanceTimeline({ ...VALID, sections: [{ start: 5, end: 1, energy: 1 }] })?.sections.length, 0)
})

test('parseDanceTimeline clamps mouth values', () => {
  const loose = JSON.parse(JSON.stringify(VALID))
  loose.mouth.values = loose.mouth.values.map(() => 1.5)
  const timeline = parseDanceTimeline(loose)
  assert.ok(timeline)
  assert.ok(timeline.mouth.values.every((v) => v <= 1))
})

test('energyAt interpolates across section boundaries', () => {
  const timeline = validTimeline()
  assert.ok(timeline)
  assert.equal(energyAt(timeline, 30), 0.82)
  assert.equal(energyAt(timeline, 75), 1.25)
  // 境界直後: 1.5秒で線形に遷移
  assert.equal(energyAt(timeline, 69.75), 0.82 + (1.25 - 0.82) * 0.5)
  assert.equal(energyAt(timeline, 69 + 1.5), 1.25)
  assert.equal(energyAt(timeline, -5), 0.82)
  assert.equal(energyAt(timeline, 200), 0.82)
})

test('mouthAt samples the 24fps curve with interpolation', () => {
  const timeline = validTimeline()
  assert.ok(timeline)
  assert.equal(mouthAt(timeline, 0), 0)
  assert.equal(mouthAt(timeline, 1 / 24), 1 / 24)
  assert.equal(mouthAt(timeline, 0.5 / 24), 0.5 / 24)
  // 末尾超えはクランプ
  assert.ok(mouthAt(timeline, 1e9) >= 0 && mouthAt(timeline, 1e9) <= 1)
})

test('blinkAt produces a closed-then-open pulse', () => {
  const timeline = validTimeline()
  assert.ok(timeline)
  assert.equal(blinkAt(timeline, 9.9), 0)
  assert.equal(blinkAt(timeline, 10.09), 1) // 0.18秒の中間で全閉
  assert.equal(blinkAt(timeline, 10.18), 0)
  assert.equal(blinkAt(timeline, 15), 0)
})

test('happyAt raises contribution inside windows with fades', () => {
  const timeline = validTimeline()
  assert.ok(timeline)
  assert.equal(happyAt(timeline, 30), 0.06)
  assert.equal(happyAt(timeline, 80), 1.0)
  assert.equal(happyAt(timeline, 68), 0) // start-1s より外
  assert.ok(happyAt(timeline, 68.5) > 0 && happyAt(timeline, 68.5) < 1.0)
})
