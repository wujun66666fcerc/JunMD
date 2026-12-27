import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { waitForWorkspace } from './fileLock.mjs'

const dir = fs.mkdtempSync(path.join(root, 'saved-notes-'))
const backup = process.argv.includes('--backup')
const state = path.join(dir, 'workspace.json')
const file = path.join(dir, '书摘.md')
const body = '清风过桥。'
fs.writeFileSync(file, body)
const note = (id, at, quote, memo) => ({
  id,
  at,
  quote,
  memo,
  before: body.slice(0, at),
  after: body.slice(at + quote.length) + '\n',
  kind: 'pen',
  color: '#ffcf46',
  tags: ['江南'],
})
const first = note('first', 0, '清风', '今天写下的心得')
const second = note('second', 2, '过桥', '原来的一句')
const img = { src: 'img/view.png', before: '', after: '' }
const records = {
  book: {
    id: 'book',
    path: file,
    name: '书摘.md',
    notes: [first, null, { ...second, memo: {}, pictures: [null, img] }],
  },
}
const draft = '未保存的草稿\n第二行'
const snapshot = {
  version: 1,
  started: true,
  records,
  tree: [
    { id: 'junmd-home', name: 'Home', children: [{ id: 'book-item', name: '', doc: 'book', children: [] }] },
  ],
  active: 'p',
  layout: { pane: { id: 'p', doc: 'book', mode: 'read' } },
  unsaved: { draft: { text: draft, eol: '\n', encoding: 'utf-8', hash: '' } },
}
const old = structuredClone(snapshot)
old.records.book.notes = [{ ...first, memo: '旧心得' }, note('lost', 4, '。', '末尾的批注'), second]
old.unsaved.draft.text = '已过时的草稿'
const bytes = (s) => '\ufeff' + JSON.stringify(s, null, 2).replaceAll('\n', '\r\n')
const primary = backup ? '{' : bytes(snapshot).slice(1)
const previous = backup ? bytes(snapshot) : bytes(old)
fs.writeFileSync(state, primary)
fs.writeFileSync(state + '.bak', previous)
function preserved(name, raw) {
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(name + '.damaged-'))
  assert.equal(files.length, 1)
  assert.equal(fs.readFileSync(path.join(dir, files[0]), 'utf8'), raw)
}
const extra = '，继续写。'
for (const restart of [false, true]) {
  const { page, errors, quit } = await launch([], path.basename(dir))
  try {
    const dialog = page.getByRole('dialog', { name: '发现未保存的草稿' })
    await dialog.waitFor({ timeout: 4000 })
    await dialog.getByText('恢复编辑').click()
    if (!restart) {
      await page.locator('.paper.live:focus').waitFor()
      await page.keyboard.press('Control+/')
    }
    await page.locator('.writer:focus').waitFor()
    const writer = page.locator('.writer')
    assert.equal(await writer.inputValue(), draft + (restart ? extra : ''))
    if (!restart) {
      await writer.focus()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText(extra)
    }
    const ws = await waitForWorkspace(state, (s) => s.unsaved?.draft?.text === draft + extra)
    const notes = ws.records.book.notes
    assert.equal(notes.length, backup ? 2 : 3)
    assert.deepEqual(notes[0], first)
    if (!backup) assert.equal(notes[1].memo, '末尾的批注')
    assert.equal(notes.at(-1).memo, backup ? '' : second.memo)
    assert.deepEqual(notes.at(-1).pictures, [img])
    if (restart) {
      const dest = path.join(dir, '续写.md')
      await page.evaluate((path) => {
        const host = chrome.webview,
          post = host.postMessage.bind(host)
        host.postMessage = (m) =>
          m.op === 'destination'
            ? host.dispatchEvent(
                new MessageEvent('message', { data: { id: m.id, result: { path, hash: '' } } }),
              )
            : post(m)
      }, dest)
      await page.keyboard.press('Control+s')
      await page.locator('.filename[data-save-state=saved]').waitFor()
      assert.equal(fs.readFileSync(dest, 'utf8'), draft + extra)
      await page.locator('#book-item').click()
      await page.locator('mark[data-note=first]').waitFor()
      assert.equal(await page.locator('mark[data-note=second]').textContent(), '过桥')
      await waitForWorkspace(state, (s) => s.layout.pane.doc === 'book' && !s.unsaved?.draft)
    }
    assert.equal(fs.readFileSync(file, 'utf8'), body)
    preserved('workspace.json', primary)
    preserved('workspace.json.bak', previous)
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
console.log('PASS latest draft, adjacent notes, original bytes and restart', backup ? 'backup' : 'primary')
