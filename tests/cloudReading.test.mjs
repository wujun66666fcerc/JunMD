import { limits, recordUsage, totals } from '../src/cloudTraffic.ts'
import test from 'node:test'
test('rolling local traffic bounds, reserved capacity, expiry and manual override', () => {
  const usage = { days: [], recent: [] }
  const now = 1000 * 86400000
  recordUsage(usage, { up: 399_999_999, down: 1_200_000_001, requests: 480 }, now)
  assert.deepEqual(limits(usage, true, now), { maxUp: 1, maxDown: 0, maxRequests: 0 })
  assert.deepEqual(limits(usage, false, now), {})
  assert.equal(limits(usage, true, now + 1800000).maxRequests, 480)
  assert.equal(totals(usage, now + 30 * 86400000).up, 399_999_999)
  assert.equal(totals(usage, now + 31 * 86400000).up, 0)
  usage.unlimited = true
  assert.deepEqual(limits(usage, true, now), {})
})
import assert from 'node:assert/strict'
import {
  parsePoint,
  serializePoint,
  parseStudy,
  serializeStudy,
  annotationValues,
  mergeStudy,
  applyStudy,
  readingStyle,
} from '../src/cloudReading.ts'
import { restoreRecord } from '../src/model.ts'
import { repairNotes } from '../src/noteData.ts'
const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const note = {
  id: 'first',
  quote: '段落',
  at: 2,
  kind: 'pen',
  color: '#ffcf46',
  before: '',
  after: '',
  memo: '心得',
  tags: ['想法'],
  margin: { height: 100 },
}
const local = (memo = '心得', tags = ['待读']) =>
  annotationValues({ tags, notes: memo ? [{ ...note, memo }] : [] })
const begin = mergeStudy(a, [], [], local()).base
test('unlinked annotations can sync and reattach without blocking other notes or tags', () => {
  const loose = { ...note, at: -1, id: 'unlinked', memo: '原句已删除' }
  const doc = { notes: [loose, note], tags: ['待读'] }
  const initial = mergeStudy(a, [], [], annotationValues(doc)).writes
  const json = serializeStudy(a, { [id]: initial })
  const wire = JSON.parse(json).docs[id].find((row) => row.key === 'n:unlinked').value
  assert(wire.at >= 0 && wire.at <= 1e9)
  const page = parseStudy(a, json)[id]
  const peer = { notes: [], tags: [] }
  applyStudy(peer, page)
  assert.equal(peer.notes[0].at, -1)
  assert.equal(peer.notes[0].memo, loose.memo)
  assert.equal(peer.notes[1].at, note.at)
  assert.deepEqual(peer.tags, doc.tags)
  assert.equal(mergeStudy(b, [page], page, annotationValues(peer)).writes.length, 0)
  peer.notes[0].at = 4
  const update = mergeStudy(b, [page], page, annotationValues(peer)).writes
  assert.equal(update.length, 1)
  assert.equal(update[0].value.at, 4)
  for (const at of [-2, -0.5, 1.1, NaN, Infinity])
    assert.throws(() => annotationValues({ tags: [], notes: [{ ...note, at }] }))
})
test('document tags and notes propagate, no machine settings, idempotent', () => {
  const doc = { tags: [], notes: [] }
  const { base, writes } = mergeStudy(b, [begin], [], annotationValues(doc))
  assert.equal(writes.length, 0)
  assert(!JSON.stringify(base).includes('height'))
  applyStudy(doc, base)
  assert.equal(doc.notes[0].memo, '心得')
  assert.deepEqual(doc.notes[0].tags, ['想法'])
  doc.notes[0].tags.push('补充')
  assert.equal(mergeStudy(b, [begin], base, annotationValues(doc)).writes.length, 1)
  assert.equal(mergeStudy(a, [begin], begin, local()).writes.length, 0)
})
test('duplicate quote hints survive v1 sync without becoming independent memo edits', () => {
  const repeat = { copies: 2, index: 1, shared: 2 }
  const original = { ...note, at: -1, before: '前文', after: '后文', repeat: { ...repeat, private: 'omit' } }
  const values = annotationValues({ notes: [original], tags: [] })
  const sent = mergeStudy(a, [], [], values).writes
  const json = serializeStudy(a, { [id]: sent })
  assert(!json.includes('omit'))
  const page = parseStudy(a, json)[id]
  const doc = { notes: [], tags: [] }
  applyStudy(doc, page)
  assert.deepEqual(doc.notes[0].repeat, repeat)
  const legacy = structuredClone(page)
  delete legacy[0].value.repeat
  const update = mergeStudy(b, [legacy], page, values)
  assert.equal(update.writes.length, 0)
  applyStudy(doc, update.base)
  assert.deepEqual(doc.notes[0].repeat, repeat)
  assert.equal(mergeStudy(b, [page], legacy, new Map([['n:first', legacy[0].value]])).writes.length, 0)
  for (const bad of [{ index: 2 }, { copies: 0 }, { shared: 5 }, { index: -1 }, { shared: 1.5 }]) {
    const wire = JSON.parse(json)
    Object.assign(wire.docs[id][0].value.repeat, bad)
    assert.throws(() => parseStudy(a, JSON.stringify(wire)))
  }
  const altered = structuredClone(legacy)
  altered[0].value.memo = '无版本记录的变更'
  assert.throws(() => mergeStudy(b, [altered], page, values), /版本不符/)
})
test('independent tag and note edits merge, deletes survive a stale device', () => {
  const edits = mergeStudy(b, [begin], begin, local('乙', [])).writes
  const result = mergeStudy(a, [begin, edits], begin, local('心得', ['待读', '阅读中']))
  const doc = { notes: [] }
  applyStudy(doc, result.base)
  assert.deepEqual(doc.tags, ['阅读中'])
  assert.equal(doc.notes[0].memo, '乙')
  const deleted = mergeStudy(b, [begin, edits], edits, local('', [])).writes
  assert.equal(mergeStudy(a, [begin, edits, deleted], begin, local()).base.filter((x) => x.value).length, 0)
  assert.equal(
    mergeStudy(a, [begin, edits, deleted], begin, local('重写')).base.find((x) => x.value)?.value.memo,
    '重写',
  )
  assert.throws(() => mergeStudy(a, [begin], edits, local()), /不完整/)
  assert.throws(() => mergeStudy(a, [[{ ...begin[0], value: null }, begin[1]]], begin, local()), /版本不符/)
})
test('simultaneous conflicting memos keep both versions, no duplicates on replay', () => {
  const aa = mergeStudy(a, [begin], begin, local('甲')).writes
  const bb = mergeStudy(b, [begin], begin, local('乙')).writes
  const result = mergeStudy(a, [begin, aa, bb], begin, local())
  const doc = { notes: [] }
  applyStudy(doc, result.base)
  assert.deepEqual(doc.notes.map((n) => n.memo).sort(), ['乙', '甲'].sort())
  const next = mergeStudy(b, [begin, aa, bb, result.writes], result.base, annotationValues(doc))
  assert.equal(next.writes.length, 0)
  assert.equal(next.base.length, 3)
})
test('line anchors travel without personal fields or unknown tags in the legacy position', () => {
  const basic = { y: 800, ratio: 0.5, offset: 512, dy: 127 }
  const header = { id, hash: 'F'.repeat(64), time: Date.now() }
  const style = { theme: 'warm', size: 18, line: 1.6, width: 720 }
  for (const tag of ['TABLE', 'FORMULA', 'PRE', 'TD', 'P', 'H3']) {
    const line = { tag, index: 0, offset: 28, y: 58 }
    const point = {
      ...header,
      path: 'private',
      spot: { ...basic, line: { ...line, text: 'private' }, memo: 'private' },
      style: { ...style, picture: 'private' },
    }
    const json = serializePoint(point, true)
    assert.ok(!json.includes('private'))
    const wire = JSON.parse(json)
    const separate = ['TABLE', 'FORMULA', 'PRE'].includes(tag)
    assert.deepEqual(wire.spot, separate ? basic : { ...basic, line })
    assert.deepEqual(wire.blockLine, separate ? line : undefined)
    assert.deepEqual(parsePoint(json), { ...header, spot: { ...basic, line }, style })
    assert.deepEqual(parsePoint(serializePoint(point, false)), { ...header, spot: { ...basic, line } })
    assert.equal(point.spot.line.tag, tag)
  }
  const blockLine = { tag: 'TABLE', index: 0, offset: 2, y: 58 }
  const read = (line, extra) =>
    parsePoint(JSON.stringify({ ...header, spot: { ...basic, line }, blockLine: extra }))
  assert.throws(() => read({ ...blockLine, tag: 'P' }, blockLine))
  assert.throws(() => read(undefined, { ...blockLine, offset: -5 }))
  assert.throws(() => read(undefined, { ...blockLine, tag: 'DIV' }))
})
test('malformed clocks, marks and unsafe preference overrides are rejected or ignored', () => {
  const read = (rows) => parseStudy(a, JSON.stringify({ version: 1, writer: a, docs: { [id]: rows } }))
  assert.equal(read(begin)[id].length, 2)
  assert.throws(() => read([...begin, ...begin]))
  assert.throws(() => read([{ ...begin[0], clock: { [a]: -1 } }]))
  assert.throws(() => read([{ ...begin[1], value: { ...note, color: 'url(x)' } }]))
  const style = { theme: 'warm', line: 1.75, size: 19, width: 800 }
  const point = {
    time: Date.now(),
    id,
    hash: 'A'.repeat(64),
    spot: { y: 810, dy: -10, offset: 620, ratio: 0.6 },
    style,
  }
  const parse = (overrides) => parsePoint(JSON.stringify({ ...point, ...overrides }))
  assert.deepEqual(parse(), point)
  assert.throws(() => parse({ time: Date.now() + 900000 }))
  assert.throws(() => parse({ spot: { ...point.spot, offset: -1 } }))
  assert.throws(() => parse({ style: { ...style, size: 10000 } }))
  assert.deepEqual(readingStyle({ ...style, picture: 'local', feed: 'x' }), style)
})
test('repair does not publish a deletion or blank memo for an unreadable note', async () => {
  const original = { ...note, id: 'second', memo: '晚霞', tags: ['散步'] }
  const prior = mergeStudy(a, [], [], annotationValues({ tags: ['待读'], notes: [note, original] })).base
  for (const damaged of [
    [null, original],
    [note, { ...original, memo: {} }],
    [note, { ...original, memo: undefined }],
    'bad',
  ]) {
    const record = {
      id,
      cloud: { id, study: structuredClone(prior) },
      notes: structuredClone(damaged),
      tags: ['待读'],
    }
    const untouched = structuredClone(record.cloud.study)
    assert(await repairNotes([record], async () => null))
    restoreRecord(record)
    assert.deepEqual(record.notes.map((n) => n.memo).sort(), ['心得', '晚霞'])
    assert.deepEqual(mergeStudy(a, [prior], record.cloud.study, annotationValues(record)).writes, [])
    record.notes[0].memo += '！'
    assert.deepEqual(record.cloud.study, untouched)
    const writes = mergeStudy(a, [prior], record.cloud.study, annotationValues(record)).writes
    assert.equal(writes.length, 1)
    assert.equal(writes[0].value.memo, record.notes[0].memo)
  }
  const deleted = {
    id,
    cloud: { id, study: structuredClone(prior) },
    tags: ['待读'],
    notes: [structuredClone(note)],
  }
  assert.equal(await repairNotes([deleted], () => assert.fail('healthy workspace')), false)
  restoreRecord(deleted)
  assert.deepEqual(
    mergeStudy(a, [prior], prior, annotationValues(deleted)).writes.map((c) => [c.key, c.value]),
    [['n:second', null]],
  )
})
test('repair respects newer synced notes and deletions without losing a later offline edit', async () => {
  const newer = mergeStudy(b, [begin], begin, local('新的心得')).base
  const removed = mergeStudy(b, [begin], begin, local('')).base
  const row = (study, notes) => ({
    id,
    path: 'memo.md',
    cloud: { id, space: a, study },
    notes,
    tags: ['待读'],
  })
  const backup =
    (study, memo = note.memo) =>
    async () =>
      JSON.stringify({ version: 1, records: { [id]: row(study, [{ ...note, memo }]) } })
  for (const study of [newer, removed]) {
    for (const missing of [[null], null, ...(study === newer ? [[{ ...note, memo: {} }]] : [])]) {
      const m = row(study, missing)
      await repairNotes([m], backup(begin))
      restoreRecord(m)
      assert.deepEqual(
        m.notes.map((n) => n.memo),
        study === newer ? ['新的心得'] : [],
      )
      assert.deepEqual(mergeStudy(a, [study], study, annotationValues(m)).writes, [])
    }
  }
  const m = row(newer, [{ ...note, memo: {} }])
  await repairNotes([m], backup(newer, '断网后继续写'))
  assert.equal(m.notes[0].memo, '断网后继续写')
})
test('legacy local image notes survive neighbouring damage without relaxing cloud validation', async () => {
  const legacy = { ...note, id: '旧-插图', pictures: [{ src: '图.svg' }], imagesOnly: true }
  const m = { notes: [structuredClone(legacy)] }
  assert.equal(await repairNotes([m], () => assert.fail('normal local picture')), false)
  m.notes.push(null)
  await repairNotes([m], async () => null)
  assert.deepEqual(m.notes, [legacy])
  assert.throws(() => annotationValues({ tags: [], notes: [{ ...legacy, id: 'local' }] }))
})
test('only compatible backup rows can fill a gap, and failed preservation changes nothing', async () => {
  const n = { ...note, id: 'tail', memo: '旧句' }
  const forFile = (path, notes) => ({ id: 'd', path, notes: structuredClone(notes) })
  const previous = forFile('first.md', [note, n])
  const current = forFile('first.md', [note, null])
  const backup = async (version = 1) => JSON.stringify({ version, records: { d: previous } })
  await assert.rejects(
    () =>
      repairNotes([current], async () => {
        throw Error('locked')
      }),
    /locked/,
  )
  assert.deepEqual(current.notes, [note, null])
  for (const [path, version] of [
    ['second.md', 1],
    ['first.md', 2],
  ]) {
    const m = forFile(path, [note, null])
    await repairNotes([m], () => backup(version))
    assert.deepEqual(m.notes, [note])
  }
  const other = forFile('first.md', [{ ...note, id: 'other' }, null])
  await repairNotes([other], backup)
  assert.deepEqual(
    other.notes.map((n) => n.id),
    ['other'],
  )
  const missing = forFile('first.md', null)
  await repairNotes([missing], backup)
  assert.deepEqual(missing.notes, previous.notes)
  const empty = forFile('first.md', [])
  assert.equal(await repairNotes([empty], () => assert.fail('intentional deletion')), false)
  previous.notes = [note, { ...note, memo: '另一笔' }]
  previous.cloud = {}
  const duplicates = forFile('first.md', null)
  await repairNotes([duplicates], backup)
  assert.deepEqual(
    duplicates.notes.map((n) => n.memo),
    ['心得', '另一笔'],
  )
  assert.equal(new Set(duplicates.notes.map((n) => n.id)).size, 2)
  assert.equal(await repairNotes([duplicates], () => assert.fail('already repaired')), false)
})
