import assert from 'node:assert/strict'
import test from 'node:test'
import { docKind, html, markdown, pane, pdf, readOnly, restorePane, supported } from '../src/model.ts'
import { bodyExt, parseIndex } from '../src/cloudVersions.ts'
import { cleanupPlan, objects } from '../src/cloudLinks.ts'
import { annotationValues, mergeStudy, parseStudy, serializeStudy, applyStudy } from '../src/cloudReading.ts'
import { repairNotes } from '../src/noteData.ts'

const a = 'a'.repeat(32)
const b = 'b'.repeat(32)
const id = 'c'.repeat(32)
const hash = 'A'.repeat(64)

test('document kind helpers recognize markdown, pdf and html accurately', () => {
  for (const name of ['a.md', 'b.MARKDOWN', 'c.mdown', 'd.mkd', 'e.mdx']) {
    assert.equal(markdown(name), true)
    assert.equal(pdf(name), false)
    assert.equal(html(name), false)
    assert.equal(docKind(name), 'md')
    assert.equal(supported(name), true)
    assert.equal(readOnly({ path: name }), false)
    assert.equal(bodyExt(name), '.md')
  }
  assert.equal(pdf('论文.PDF'), true)
  assert.equal(docKind('论文.PDF'), 'pdf')
  assert.equal(supported('论文.PDF'), true)
  assert.equal(readOnly({ path: 'D:\\docs\\论文.pdf' }), true)
  assert.equal(bodyExt('论文.PDF'), '.pdf')

  for (const name of ['交互页.html', 'page.HTM']) {
    assert.equal(html(name), true)
    assert.equal(docKind(name), 'html')
    assert.equal(supported(name), true)
    assert.equal(readOnly({ path: name }), true)
    assert.equal(bodyExt(name), '.html')
  }
  assert.equal(supported('notes.txt'), false)
  assert.equal(supported('app.exe'), false)
})

test('cloud index and cleanup support pdf and html objects without weakening validation', () => {
  const pdfDoc = { id, name: '研究报告.pdf', clock: { [a]: 1 }, hash, images: [] }
  const htmlDoc = { id: b, name: '交互演示.html', clock: { [a]: 1 }, hash: 'B'.repeat(64), images: [] }
  const parsed = parseIndex(a, JSON.stringify({ version: 1, writer: a, docs: [pdfDoc, htmlDoc] }))
  assert.equal(parsed[id].name, '研究报告.pdf')
  assert.equal(parsed[b].name, '交互演示.html')
  assert.deepEqual(objects(pdfDoc), [hash + '.pdf'])
  assert.deepEqual(objects(htmlDoc), ['B'.repeat(64) + '.html'])

  const page = (writer, fields = {}) => JSON.stringify({ writer, version: 1, docs: [], ...fields })
  const plan = cleanupPlan({
    [a]: page(a, { erased: { [id]: [hash + '.pdf', 'C'.repeat(64) + '.html'] } }),
    [b]: page(b, { docs: [{ ...htmlDoc, clock: { [b]: 1 } }] }),
  })
  assert.deepEqual(plan.keys.sort(), ['C'.repeat(64) + '.html', hash + '.pdf'].sort())

  assert.throws(() => parseIndex(a, JSON.stringify({ version: 1, writer: a, docs: [{ ...pdfDoc, name: 'bad.exe' }] })))
})

test('cloud study notes preserve optional PDF page while keeping markdown notes unchanged', () => {
  const mdNote = {
    id: 'md1',
    quote: '原文',
    at: 0,
    before: '',
    after: '',
    kind: 'highlight',
    color: '#ffcf46',
    memo: '想法',
    tags: ['重点'],
  }
  const mdValues = annotationValues({ tags: [], notes: [mdNote] })
  assert.equal(Object.hasOwn(mdValues.get('n:md1'), 'page'), false)

  const pdfNote = { ...mdNote, id: 'pdf1', page: 3, memo: '第三页批注' }
  const writes = mergeStudy(a, [], [], annotationValues({ tags: ['论文'], notes: [pdfNote] })).writes
  const json = serializeStudy(a, { [id]: writes })
  const remote = parseStudy(a, json)[id]
  const peer = { notes: [], tags: [] }
  applyStudy(peer, remote)
  assert.equal(peer.notes[0].page, 3)
  assert.equal(peer.notes[0].memo, '第三页批注')
  assert.deepEqual(peer.tags, ['论文'])

  for (const badPage of [0, -1, 1.5, NaN]) {
    assert.throws(() => annotationValues({ tags: [], notes: [{ ...pdfNote, page: badPage }] }))
  }
})

test('noteData repairs invalid PDF page numbers without losing readable memos', async () => {
  const record = {
    id,
    path: 'a.pdf',
    name: 'a.pdf',
    tags: [],
    assets: [],
    notes: [
      {
        id: 'p1',
        quote: '摘录',
        at: 0,
        before: '',
        after: '',
        kind: 'pen',
        color: '#66cd9a',
        memo: '保留心得',
        tags: [],
        page: -5,
      },
    ],
  }
  assert.equal(await repairNotes([record], async () => null), true)
  assert.equal(record.notes[0].page, undefined)
  assert.equal(record.notes[0].memo, '保留心得')
})

test('restorePane keeps valid browser URLs and clears unsafe schemes', () => {
  const p = pane()
  p.doc = 'old'
  p.browser = { url: 'http://localhost:3000/docs', title: '本地文档' }
  restorePane(p, { old: { id: 'old' } })
  assert.equal(p.doc, '')
  assert.equal(p.browser?.url, 'http://localhost:3000/docs')
  assert.equal(p.browser?.title, '本地文档')
  assert.equal(p.mode, 'read')

  p.browser = { url: 'javascript:alert(1)', title: 'bad' }
  restorePane(p, {})
  assert.equal(p.browser?.url, '')
})
