import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { waitForWorkspace } from './fileLock.mjs'
const draftCase = process.argv.includes('--draft')
const brokenHistory = process.argv.includes('--partial')
const sizes = process.argv.includes('--sizes')
const assets = process.argv.includes('--assets')
const dir = fs.mkdtempSync(path.join(root, 'view-restore-'))
const state = path.join(dir, 'workspace.json')
const records = {},
  children = []
for (const id of ['a', 'b']) {
  const name = id + '.md',
    file = path.join(dir, name)
  records[id] = { id, path: file, name }
  fs.writeFileSync(file, '正文 ' + id)
  children.push({ id: 'item-' + id, name: '', doc: id, children: [] })
}
const view = (doc) => ({ doc, mode: 'read', spot: { y: 0, offset: 0, dy: 0, ratio: 0 }, fold: [] })
const pane = {
  ...view('a'),
  id: 'p',
  outline: false,
  side: 'right',
  width: 220,
  past: [view('b'), view('gone')],
  future: [],
  memory: { b: view('a') },
}
const data = {
  version: 1,
  started: true,
  active: 'p',
  layout: { pane },
  records,
  tree: [{ id: 'junmd-home', name: 'Home', children }],
}
const draft = '当天的批注和草稿\n第二行'
if (sizes) {
  records.a.codeSize = {
    0: null,
    12: { width: 404, height: 9000 },
    70: { width: 520, leading: 1.5 },
    bad: null,
  }
  records.b.codeSize = 'unreadable'
}
if (assets) records.a.assets = [null, { path: path.join(dir, 'img', 'pic.png'), hash: 'A'.repeat(64) }]
if (draftCase) {
  if (brokenHistory) pane.past.push(null)
  else pane.memory.b = null
  data.unsaved = { draft: { text: draft, eol: '\n', encoding: 'utf-8', hash: '' } }
}
fs.writeFileSync(state, JSON.stringify(data))
fs.writeFileSync(state + '.bak', '{"version":1,"started":true}')
const { page, errors, quit } = await launch([], path.basename(dir))
try {
  const visible = (id) =>
    page
      .locator('.paper.read p')
      .filter({ hasText: '正文 ' + id })
      .waitFor({ timeout: 1900 })
  if (draftCase) {
    await page.getByRole('dialog', { name: '发现未保存的草稿' }).waitFor({ timeout: 2600 })
    await page.getByRole('dialog', { name: '发现未保存的草稿' }).getByText('恢复编辑').click()
    await page.locator('.paper.live').waitFor()
    await page.keyboard.press('Control+/')
    assert.equal(await page.locator('.writer').inputValue(), draft)
    const ws = await waitForWorkspace(state, (s) => s.records.draft)
    assert.equal(ws.unsaved.draft.text, draft)
    assert.equal(ws.records.draft.path, '')
    assert.equal(ws.tree[0].children.length, 2)
    if (sizes) {
      assert.deepEqual(ws.records.a.codeSize, {
        12: { width: 404, leading: 1.7 },
        70: { width: 520, leading: 1.5 },
      })
      assert.equal(ws.records.b.codeSize, undefined)
    }
    if (assets) assert.deepEqual(ws.records.a.assets, [records.a.assets[1]])
  } else {
    await visible('a')
    await page.locator('#item-b').click()
    await visible('b')
    const back = page.getByRole('button', { name: '后退', exact: true })
    await back.click()
    await visible('a')
    await back.click()
    await visible('b')
    await page.getByRole('button', { name: '前进', exact: true }).click()
    await visible('a')
  }
  for (const id of ['a', 'b']) assert.equal(fs.readFileSync(records[id].path, 'utf8'), '正文 ' + id)
  assert.deepEqual(errors, [])
  console.log('PASS retained records and navigation', draftCase ? 'with draft' : '')
} finally {
  await quit()
}
