import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headingIndex, fragmentLink } from '../src/headingIndex.ts'

const h = (title, legacyTitle) => ({ level: 2, title, legacyTitle })

test('Unique canonical ids take precedence over exact text, loose matches and old names', () => {
  const blocks = [h('表-1'), h('表'), { level: 0 }, h('表'), h(''), h('结论!'), h('结论?'), h('结论-1')]
  const { entries, find } = headingIndex(blocks)
  assert.deepEqual(
    entries.map((x) => x.id),
    ['表-1', '表', '表-2', '结论', '结论-1', '结论-1-1'],
  )
  assert.deepEqual(
    entries.map((x) => x.index),
    [0, 1, 3, 5, 6, 7],
  )
  for (const item of entries) assert.equal(find(item.id), item)
  assert.equal(find('结论?').index, 6)
  assert.equal(find('结论！').index, 5)
  assert.equal(find(''), undefined)
})

test('Legacy numbering is for lookup only and never takes over a current id', () => {
  const blocks = [h('API_v2', 'APIv2'), h('APIv2'), h('接口', '[接口](本地文件.md)'), h('接口'), h('接口')]
  const index = headingIndex(blocks)
  assert.equal(index, headingIndex(blocks))
  assert.deepEqual(
    index.entries.map((x) => x.id),
    ['api_v2', 'apiv2', '接口', '接口-1', '接口-2'],
  )
  assert.equal(index.find('API_v2').index, 0)
  assert.equal(index.find('apiv2').index, 1)
  assert.equal(index.find('apiv2-1').index, 1)
  assert.equal(index.find('接口本地文件md').index, 2)
  assert.equal(index.find('接口-1').index, 3)
  assert.equal(index.find('缺少的标题'), undefined)
  const updated = headingIndex(blocks.slice(1))
  assert.equal(updated.find('apiv2-1'), undefined)
  assert.equal(updated.find('api_v2'), undefined)
  assert.equal(index.find('api_v2').index, 0)
})

test('Anchor destinations keep readable Unicode, whitespace and Markdown delimiters distinct', () => {
  const { entries, find } = headingIndex([h('读  书\tPlan_２'), h('()'), h('📝'), h('📝')])
  assert.deepEqual(
    entries.map((x) => x.id),
    ['读-书-plan_２', '()', '📝', '📝-1'],
  )
  assert.equal(find('  读 书 PLAN_２ '), entries[0])
  assert.equal(fragmentLink(entries[1].id), '#%28%29')
  for (const item of entries) assert.equal(find(decodeURIComponent(fragmentLink(item.id).slice(1))), item)
})

test('Repeated lookups use the block sequence that produced the links', () => {
  const n = 12000
  const blocks = Array.from({ length: n }, () => h('示例'))
  const { find, entries } = headingIndex(blocks)
  for (let i = n - 1; i >= 1; i--) assert.equal(find('示例-' + i), entries[i])
  assert.equal(find('示例'), entries[0])
})
