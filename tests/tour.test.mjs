import test from 'node:test'
import assert from 'node:assert/strict'
import { lessons, tourPlan } from '../src/tourSteps.ts'

test('All installs cross the baseline once. Updates without lessons and downgrades are silent.', () => {
  const full = lessons.filter(({ version }) => version === '1.8.0').map(({ step }) => step)
  assert.equal(full.length, 18)
  assert.equal(new Set(lessons.map((item) => item.step)).size, lessons.length)
  for (const seen of ['', '1.7.19', '1.2.0']) assert.deepEqual(tourPlan(seen, '1.8.0'), full)
  assert.deepEqual(tourPlan('1.8.0', '1.8.0'), [])
  assert.deepEqual(tourPlan('1.8.0', '1.8.1'), ['movePhoto', 'zoomFormula', 'moveFormula', 'nest', 'route'])
  assert.deepEqual(tourPlan('1.8.1', '1.8.1'), [])
  assert.deepEqual(tourPlan('1.8.8', '1.8.9'), ['inlineMemo'])
  assert.deepEqual(tourPlan('1.8.2', '1.8.0'), [])
})
test('Only new lessons are shown across skipped versions, replay keeps teaching order', () => {
  const entries = [
    ['1.8.0', 'drop'],
    ['1.8.10', 'sort'],
    ['1.8.2', 'edit'],
    ['1.9.0', 'memo'],
  ].map(([version, step]) => ({ version, step }))
  assert.deepEqual(tourPlan('1.8.0', '1.8.1', entries), [])
  assert.deepEqual(tourPlan('1.8.0', '1.8.9', entries), ['edit'])
  assert.deepEqual(tourPlan('1.8.0', '1.8.10', entries), ['sort', 'edit'])
  assert.deepEqual(tourPlan('1.8.2', '1.8.10', entries), ['sort'])
  assert.deepEqual(tourPlan('', '1.8.10', entries), ['drop', 'sort', 'edit'])
})
