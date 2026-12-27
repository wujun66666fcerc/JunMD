import assert from 'node:assert/strict'
import test from 'node:test'
import { locateResult, scanLibrary, searchCatalog, visibleResults } from '../src/librarySearch.ts'

function entry(name, tags = [], notes = [], folder = 'home') {
  return { path: folder, parents: [folder], record: { id: name, name, path: name, tags, notes } }
}

test('exact file, prefix, infix, tag and note keep a stable order within each group', () => {
  const entries = [
    entry('摘录.md', [], [{ id: 'n', quote: '功课', memo: '计划', tags: ['复习'] }]),
    entry('其它.md', ['计划']),
    entry('周计划.md'),
    entry('计划甲.md'),
    entry('计划乙.md'),
    entry('计划.md'),
    entry('计划.archive.md', [], [], 'other'),
  ]
  const names = (q, folder = '', tag = '') =>
    searchCatalog(entries, q, folder, tag).hits.map((h) => h.note ?? h.id)
  assert.deepEqual(names('计划', 'home'), ['计划.md', '计划甲.md', '计划乙.md', '周计划.md', '其它.md', 'n'])
  assert.deepEqual(names('', 'home', '复习'), ['n'])
  assert.deepEqual(names('计划', 'other'), ['计划.archive.md'])
  assert.deepEqual(names('').slice(0, 3), ['摘录.md', 'n', '其它.md'])
  assert.deepEqual(searchCatalog(entries, '', '', '').files, [])
  assert.deepEqual(searchCatalog(entries, '计划', '', '复习').files, [])
})

async function found(texts, word) {
  const files = texts.map((_, i) => ({ id: String(i), path: 'Home' }))
  let final
  await scanLibrary(
    files,
    word,
    async (f) => texts[Number(f.id)],
    () => false,
    (bodies, count, done) => {
      if (done) final = { bodies, count, word, quick: [] }
    },
  )
  return final
}

test('sparse and dense files keep exact source offsets across page boundaries', async () => {
  const before = '🚲' + '字'.repeat(29)
  const sparse = '段落'.repeat(1000) + before + '词' + '字'.repeat(51) + '🚲'
  const dense = '词项'.repeat(800)
  const data = await found([sparse, '没有命中', dense, sparse], '词')
  assert.equal(data.count, 802)
  assert.equal(data.bodies.length, 3)
  assert(!('text' in data.bodies[0]), 'a single excerpt must not retain a long article')
  const rows = visibleResults(data, 802)
  for (const n of [1, 59, 60, 61, 481, 801]) assert.deepEqual(visibleResults(data, n), rows.slice(0, n))
  assert.equal(rows[60].offset, 118)
  assert.equal(rows[801].id, '3')
  for (const row of rows) {
    assert.equal(row.snippet[row.highlight], '词')
    assert(row.snippet.isWellFormed())
  }
})

test('search excerpts keep whole characters at their outer edges and the original match position', async () => {
  const lead = '🧑🏽‍🔧',
    tail = '👨‍👨‍👧‍👦'
  const context = lead + '前'.repeat(29) + '词' + '后'.repeat(51) + tail
  const text = '行'.repeat(200) + context + '尾'.repeat(60)
  const sparse = await found([text], '词')
  const [hit] = visibleResults(sparse, 1)
  assert.equal(hit.snippet, context)
  assert.equal(hit.highlight, lead.length + 29)
  assert.equal(locateResult(text, hit, '词'), text.indexOf('词'))
  assert.equal(locateResult('行' + text, hit, '词'), text.indexOf('词') + 1)
  const entries = [
    entry(
      '指南.md',
      [],
      [{ id: 'n', quote: '行'.repeat(18) + lead + '前'.repeat(23) + '词', memo: '心得', tags: [] }],
    ),
  ]
  const [note] = searchCatalog(entries, '词', '', '').hits
  assert.equal(note.snippet, '…' + lead + '前'.repeat(23) + '词  心得')
})
test('long notes keep a short preview and never count the added ellipsis as a match', () => {
  const entries = [
    entry(
      '行程.md',
      [],
      [{ id: 'm', quote: '车票', memo: '甲'.repeat(110) + '…' + '乙'.repeat(1000), tags: ['📌'] }],
    ),
  ]
  const note = (word) => searchCatalog(entries, word, '', '').hits.find((hit) => hit.note)
  const hit = note('…')
  assert(hit.snippet.startsWith('…'))
  assert(hit.highlight > 1)
  assert.equal(hit.snippet[hit.highlight], '…')
  for (const word of ['', '…', '甲', '📌']) assert(note(word).snippet.length < 140)
  assert.equal(note('📌').highlight, -1)
  assert(!note('不存在'))
})
test('a moved excerpt is located by context or a unique literal, ambiguous matches require reselection', async () => {
  const [row] = visibleResults(await found(['Hello .. HELLO!'], 'hello'), 1)
  assert.equal(locateResult('行首 Hello .. HELLO!', row, 'hello'), 3)
  assert.equal(locateResult('另一段 HELLO', row, 'hello'), 4)
  assert.equal(locateResult('hello 和 hello', row, 'hello'), undefined)
  assert.equal(locateResult('已删除', row, 'hello'), undefined)
})

test('a cancelled scan releases pending reads without publishing or starting more', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let stopped = false,
    reads = 0,
    updates = 0
  const files = Array.from({ length: 300 }, (_, i) => ({ id: String(i), path: 'Home' }))
  const pending = scanLibrary(
    files,
    '稿',
    async () => {
      reads++
      await gate
      return '草稿'
    },
    () => stopped,
    () => updates++,
  )
  assert(reads > 0 && reads <= 4)
  const started = reads
  stopped = true
  release()
  await pending
  assert.equal(reads, started)
  assert.equal(updates, 0)
})
