import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, decide, heads, joined, parseIndex, remoteHead } from '../src/cloudVersions.ts'

const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const one = { id, name: '第一篇.md', clock: { [a]: 1 }, hash: '1'.repeat(64), images: [] }
const two = { ...one, hash: '2'.repeat(64), clock: advance(b, [one]) }
const three = { ...one, hash: '3'.repeat(64), clock: advance(a, [one]) }

test('original UTC mtime wins even for backdated edits, concurrent saves and 1ms differences', () => {
  const modified = Date.UTC(2026, 11, 1)
  const early = { ...one, modified }
  const late = { ...two, modified: modified + 1 }
  const last = { ...three, modified: modified + 2 }
  assert.equal(decide([late], early, last), 'upload')
  assert.equal(decide([late], undefined, early), 'pull')
  assert.equal(decide([late], late, early), 'pull')
  assert.equal(decide([late, last], early, late), 'pull')
  assert.equal(decide([last, late], early, last), 'same')
  assert.equal(decide([late], undefined, { ...last, modified: late.modified }), 'conflict')
  assert.equal(decide([late, { ...last, modified: late.modified }], early, early), 'conflict')
  assert.equal(decide([late], early, { ...late, modified }), 'same')
  assert.equal(decide([late], late, { ...late, modified: modified + 9999 }), 'same')
  assert.equal(decide([late], undefined, last), 'upload')
  assert.equal(decide([late], last, last), 'incomplete')
  assert.equal(decide([one], undefined, last), 'conflict')
  assert.equal(
    decide([late], one, { ...one, modified: modified + 5000 }),
    'pull',
    'the download time of an unchanged legacy copy must not promote old bytes',
  )
  const accepted = { ...last, clock: advance(a, [late]), modified: late.modified }
  assert.equal(
    decide([accepted], late, late),
    'pull',
    'a previously resolved tie must not reopen on the unchanged device',
  )
  assert.equal(decide([accepted], late, { ...late, hash: one.hash }), 'conflict')
  const received = { ...early, modified: modified + 5000 }
  assert.equal(decide([{ ...early, clock: advance(b, [one]) }], one, received), 'same')
  assert.equal(
    decide([late], early, received, received.modified),
    'pull',
    'remember the arrival timestamp after acknowledging identical bytes',
  )
  assert.equal(decide([late], early, { ...received, hash: three.hash }, received.modified), 'upload')
  assert.equal(
    decide([late], early, { ...received, modified: received.modified + 1 }, received.modified),
    'upload',
  )
})

test('cloud sync compares ancestry, including equal saves, missing rows and deletes', () => {
  assert.equal(decide([], undefined, one), 'upload')
  assert.equal(decide([one]), 'pull')
  assert.equal(decide([two], one, one), 'pull')
  assert.equal(decide([two], one, two), 'same')
  assert.equal(decide([one], one, three), 'upload')
  assert.equal(decide([two], one, three), 'conflict')
  assert.equal(decide([], one, one), 'incomplete')
  assert.equal(decide([one], two, one), 'incomplete')
  const gone = { ...two, deleted: true }
  assert.equal(decide([gone], one, one), 'trash')
  assert.equal(decide([gone], one, three), 'conflict')
  assert.equal(decide([two, three]), 'conflict')
  assert.equal(decide([two, { ...three, hash: two.hash }], one, one), 'pull')
})
test('same version with different content must not replace a clean local file', () => {
  assert.equal(decide([{ ...one, hash: two.hash }], one, one), 'incomplete')
  assert.equal(decide([{ ...one, deleted: true }], one, one), 'incomplete')
  assert.throws(() => heads({ [a]: { [id]: two }, [b]: { [id]: { ...two, hash: three.hash } } }))
})
test('independent writers retain both versions until an explicit merge', () => {
  const rows = heads({ [a]: { [id]: three }, [b]: { [id]: two } }).get(id)
  assert.equal(rows.length, 2)
  const merged = { ...three, clock: advance(a, rows) }
  assert.deepEqual(joined(rows), { [a]: 2, [b]: 1 })
  assert.deepEqual(heads({ [b]: { [id]: two }, [a]: { [id]: merged } }).get(id), [merged])
})
test('reject unsupported, malformed and unsafe remote data before use', () => {
  const read = (...docs) => parseIndex(a, JSON.stringify({ version: 1, writer: a, docs }))
  assert.deepEqual(read(one)[id], one)
  const dated = { ...one, modified: 1700000000001 }
  assert.deepEqual(read(dated)[id], dated)
  for (const bad of [
    ...[null, '1', -1, 1.1, Number.MAX_SAFE_INTEGER].map((modified) => ({ modified })),
    { name: '../原件.md' },
    { name: 'a.exe' },
    { name: 'CON.md' },
    { name: ' trail.md' },
    { clock: { [a]: Number.MAX_SAFE_INTEGER } },
    { hash: '..' },
    { clock: {} },
    { id: 'constructor' },
    { images: [{ name: 'photo.png', hash: one.hash }] },
  ])
    assert.throws(() => read({ ...one, ...bad }))
  assert.throws(() => read(one, one))
  assert.throws(() => parseIndex(a, '{}'))
})

test('relative pictures are additive for identical Markdown, never a newer text edit', () => {
  const photo = { name: 'images/章节/图 一.png', hash: two.hash }
  const raw = { ...one, modified: 100 }
  const rich = { ...raw, attachments: [photo], clock: advance(b, [raw]) }
  const other = { ...raw, attachments: [{ ...photo, name: 'img/other.png' }] }
  assert.equal(decide([raw], raw, rich), 'repair')
  assert.equal(decide([rich], raw, raw), 'repair')
  assert.equal(decide([rich], raw, other), 'repair')
  assert.equal(decide([rich], rich, rich), 'same')
  assert.equal(decide([rich], rich, { ...raw, modified: 300 }, 300), 'repair')
  assert.equal(decide([rich], raw, { ...rich, attachments: [{ ...photo, hash: one.hash }] }), 'imageConflict')
  assert.equal(decide([{ ...two, modified: 200 }], raw, { ...rich, modified: 300 }, 300), 'pull')
  assert.equal(decide([raw], rich, rich), 'incomplete')
})

test('concurrent image backfills are additive across timestamps and on a third device', () => {
  const x = { name: 'images/a.jpg', hash: two.hash }
  const y = { name: 'images/b.jpg', hash: three.hash }
  const left = { ...one, attachments: [x], modified: 100 }
  const stale = { ...three, modified: 80 }
  for (const modified of [100, 120]) {
    const right = { ...one, attachments: [y], modified, clock: { [b]: 1 } }
    const rows = [right, left]
    assert.deepEqual(remoteHead(rows).attachments, [y, x])
    assert.equal(decide(rows, undefined, stale), 'pull')
    assert.equal(decide(rows, undefined, right), 'repair')
    assert.equal(decide(rows, undefined, { ...right, attachments: [x, y] }), 'same')
    assert.equal(decide(rows), 'pull')
  }
  const newer = { ...left, modified: 120, clock: { [b]: 1 } }
  const another = { ...left, attachments: [{ ...x, hash: one.hash }, y] }
  assert.deepEqual(remoteHead([newer, another]).attachments, [x, y])
  assert.equal(decide([newer, another], undefined, another), 'imageConflict')
  assert.equal(decide([newer, { ...another, modified: newer.modified }]), 'conflict')
})

test('only portable image paths in the two companion folders are allowed', () => {
  const read = (attachments) =>
    parseIndex(a, JSON.stringify({ version: 1, writer: a, docs: [{ ...one, attachments }] }))[id]
  const p = { name: 'images/课件/图 1.PNG', hash: two.hash }
  assert.deepEqual(read([p]).attachments, [p])
  for (const bad of [null, {}, [null], [p, { ...p, name: p.name.toLowerCase() }], [{ ...p, hash: '..' }]])
    assert.throws(() => read(bad))
  for (const name of [
    '../images/p.png',
    'images/../p.png',
    'images//p.png',
    'images/./p.png',
    'images/CON.png',
    'images/p.exe',
    'img/a.png:stream.png',
    'photos/p.png',
    'images/dir./p.png',
    'images/a\\b.png',
    'images/%2e%2e/p.png',
    'images/aux/x.jpg',
    'images/x.png\n',
    'img/jun-' + a + '.png',
  ])
    assert.throws(() => read([{ ...p, name }]), name)
})
