import test from 'node:test'
import assert from 'node:assert/strict'
import { fitCode, lateralTravel, projectMedia, scrollForCode } from '../src/resizeMath.ts'

test('Simultaneous wraps use adjacent font steps, never a false minimum or maximum', () => {
  let prev = 0
  for (let height = 140; height <= 800; height += 1) {
    const occupied = (zoom) => zoom * (zoom < 130 ? 1 : 2)
    const fit = fitCode(
      Math.min(200, Math.max(70, Math.round(height / 1.7))),
      70,
      (zoom) => height / occupied(zoom),
    )
    assert.equal(fit.limit, undefined)
    assert.ok(Math.abs(occupied(fit.zoom) * fit.leading - height) < 1e-6)
    assert.ok(fit.zoom >= prev && fit.leading >= 1.2 && fit.leading <= 2.41)
    prev = fit.zoom
  }
  assert.deepEqual(
    fitCode(101, 70, (z) => 50 / z),
    { zoom: 70, leading: 1.36, limit: 'minimum' },
  )
  assert.deepEqual(
    fitCode(101, 70, (z) => 450 / z),
    { zoom: 200, leading: 2.04, limit: 'maximum' },
  )
})

test('Fast probes only change layout cost, regardless of the preceding drag path', () => {
  for (let height = 50; height < 1250; height += 3) {
    const required = (z) => height / (z * Math.ceil(z / 64))
    const ideal = fitCode(121, 71.9, required)
    for (const prediction of [0, 71.9, 87, 105.2, 127.8, 130, 167, 197.4, 200, 310]) {
      for (const limit of [undefined, 'minimum', 'maximum']) {
        assert.deepEqual(fitCode(121, 71.9, required, { prediction, limit }), ideal)
      }
    }
  }
  const reads = []
  const constrained = fitCode(
    110,
    71.9,
    (z) => {
      reads.push(z)
      return 50 / z
    },
    { limit: 'minimum', prediction: 110 },
  )
  assert.equal(constrained.limit, 'minimum')
  assert.deepEqual(reads, [71.9])
})

test('Only an exhausted vertical gesture filters hand tremor, without a jump into horizontal travel', () => {
  for (const overrun of [-100, 0, 0.5, 2, 6.8, 10.9, 11, 12, 1300]) {
    let last = -20
    for (let i = -200; i <= 200; i++) {
      const x = i / 10
      const observed = lateralTravel(x, overrun, 22)
      if (overrun <= 0 || Math.abs(x) >= 11) assert.equal(observed, x)
      if (overrun >= 11 && Math.abs(x) <= 3) assert.equal(Math.abs(observed), 0)
      assert.ok(observed >= last && observed - last <= 0.150001)
      last = observed
    }
  }
})

test('No scroll budget at either size limit, independently of block or viewport height', () => {
  for (const limit of ['minimum', 'maximum']) {
    for (const before of [0, 0.8, 300, 13072.125, 99000]) {
      for (const over of [-60000, -23, 0, 90, 20000]) {
        assert.equal(scrollForCode(before, before + over, 0, limit), before)
      }
    }
  }
})

test('At a limit only the reachable fraction of the edge scroll is applied', () => {
  for (const limit of ['minimum', 'maximum']) {
    for (let dh = -640; dh <= 640; dh += 8)
      for (let dy = -1000; dy <= 1000; dy += 10) {
        const scroll = scrollForCode(700, 700 + dh - dy, dh, limit) - 700
        const corner = dh - scroll
        assert.ok(Math.sign(dh) * scroll >= 0 && Math.abs(scroll) <= Math.abs(dh))
        assert.ok(Math.sign(dh) * corner >= 0 && Math.abs(corner) <= Math.abs(dy))
        assert.ok(corner * dy >= 0)
      }
  }
  assert.equal(scrollForCode(7500, 7501.8, 0, undefined), 7501.8)
})

test('Media travel stops at the intersection, including a single oversize pointer event', () => {
  const scale = { initial: 100, minimum: 60, maximum: 200, horizontal: 0.5, vertical: 0.25 }
  const base = { x: 0, y: 0, travel: 0, value: 100 }
  const point = projectMedia(scale, base, 200, 300, 100)
  assert.deepEqual(point, { x: 100, y: 150, travel: 50, value: 200 })
  assert.equal(projectMedia(scale, point, 500, 600, 200), point)
  const reverse = projectMedia(scale, point, 80, 0, 0)
  assert.equal(reverse.value, 140)
  const min = projectMedia(scale, reverse, -240, 0, 0)
  assert.deepEqual(min, { x: -80, y: 0, travel: 0, value: 60 })
  assert.equal(projectMedia(scale, min, -250, -300, -80), min)
})
test('Repeated outward strokes never translate any of the four saturated image corners', () => {
  for (const h of [-1, 1])
    for (const v of [-1, 1]) {
      const scale = { initial: 790, minimum: 40, maximum: 790, horizontal: h * 0.9, vertical: v * 0.3 }
      const point = { value: 790, x: 0, y: 0, travel: 0 }
      for (let step = 0; step < 200; step++)
        assert.equal(projectMedia(scale, point, h * step, v * step, v * step), point)
    }
})
