import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanupPlan, identity, readLibrary, status, week } from '../src/cloudLinks.ts'
import { locations, paths, relocate, validPath } from '../src/cloudFolders.ts'
const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const hash = 'A'.repeat(64),
  photo = { name: 'jun-' + a + '.png', hash: 'B'.repeat(64) }
const page = (writer, fields = {}) => JSON.stringify({ writer, version: 1, docs: [], ...fields })
const record = (writer, at) => page(writer, { links: { [id]: at } })
test('retention starts at the last release, and stops on any restored device', () => {
  const at = Date.UTC(2026, 11, 1)
  const info = (t) => status(readLibrary({ [a]: record(a, at), [b]: record(b, t) }).library, id)
  assert.equal(info(at + 1).expires, at + 1 + 7 * 86400000)
  assert.equal(info(at - 1).expires, at + week)
  assert.equal(info(0).expires, 0)
  assert.equal(info(0).count, 1)
  assert.equal(status(readLibrary({ [a]: page(a) }).library, id).expires, 0)
  for (const x of [1, -1, '0', null, {}, 1e17]) assert.throws(() => readLibrary({ [a]: record(a, x) }))
})
test('shared photo, current body and recoverable history survive cleanup', () => {
  const row = { id: b, name: '稿.md', images: [photo], clock: { [b]: 1 }, hash }
  const old = 'C'.repeat(64) + '.md',
    key = 'D'.repeat(64) + '.md'
  const make = (keys) => ({
    [a]: page(a, { erased: { [id]: keys } }),
    [b]: page(b, { docs: [row], history: { [b]: [old] } }),
  })
  assert.deepEqual(cleanupPlan(make([hash + '.md', photo.hash + '.png', old, key])).keys, [key])
  assert.throws(() => cleanupPlan(make(['../' + key])))
  assert.equal(cleanupPlan(make([])).ids.size, 0)
})
test('same name and content match without combining different bodies, names or pictures', () => {
  const contents = { hash, images: [photo] }
  const item = identity('A.md', contents)
  assert.equal(identity('a.md', contents), item)
  assert.notEqual(identity('B.md', contents), item)
  assert.notEqual(identity('A.md', { ...contents, hash: 'B'.repeat(64) }), item)
  assert.notEqual(identity('A.md', { hash, images: [] }), item)
})
test('concurrent moves converge independent of scan order, unsafe paths are rejected', () => {
  const folders = (tick, path) => ({ folders: { [id]: { tick, path } } })
  const x = folders(2, ['Home', '子目录']),
    y = folders(2, ['书架'])
  assert.deepEqual(locations({ [a]: x, [b]: y }), locations({ [b]: y, [a]: x }))
  assert.deepEqual(locations({ [b]: y, [a]: folders(1, ['Home']) })[id].path, ['书架'])
  for (const path of [
    [],
    ['..'],
    ['C:\\data'],
    ['Home', 'a/b'],
    ['NUL'],
    ['  '],
    ['a.'],
    ['Home', null],
    Array(101).fill('a'),
  ]) {
    assert.equal(validPath(path), false)
    assert.throws(() => readLibrary({ [a]: page(a, folders(1, path)) }))
  }
})
test('relocation keeps local siblings, Home and leaf identity, and reuses matching branches', () => {
  const leaf = (doc) => ({ id: 'entry' + doc, doc, name: '', children: [] })
  const tree = [{ id: 'junmd-home', name: 'Home', children: [leaf(a), leaf(b), leaf('local')] }]
  const path = ['库', '课程', '章节']
  const next = relocate(
    tree,
    new Map([
      [a, path],
      [b, path],
    ]),
  )
  assert.equal(next.length, 2)
  assert.deepEqual(paths(next).get('local'), ['Home'])
  assert.equal(next[1].children[0].children[0].children[1].id, 'entry' + b)
  assert.equal(tree[0].children.length, 3)
  assert.equal(
    relocate(
      next,
      new Map([
        [a, ['Home']],
        [b, ['Home']],
      ]),
    ).length,
    1,
  )
})
