import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'move-copy-'))
const profile = path.join(dir, 'profile')
const home = path.join(profile, 'UserData', 'Home')
const before = path.join(home, '随笔', '读书.md')
const after = path.join(home, '摘录', '读书.md')
const original = path.join(dir, '来稿.md')
const copy = path.join(dir, '定稿.md')
fs.mkdirSync(path.dirname(before), { recursive: true })
const source = '\ufeff外部来稿\r\n文字\n'
fs.writeFileSync(original, source)
fs.writeFileSync(before, '读书')
const item = (id, file, userFile) => ({
  id,
  path: file,
  name: path.basename(file),
  userFile,
  assets: [],
  notes: [],
  tags: [],
})
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records: { u: item('u', before, true), ext: item('ext', original) },
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'personal', name: '随笔', children: [{ id: 'reading', name: '', doc: 'u', children: [] }] },
          { id: 'imports', name: '收件', children: [{ id: 'mail', name: '', doc: 'ext', children: [] }] },
        ],
      },
    ],
  }),
)
const visible = (page) => page.locator('.treeRow.leaf').evaluateAll((rows) => rows.map((r) => r.title))
const { page, quit, delay, errors } = await launch([original], path.relative(root, profile))
let found
try {
  await page.waitForSelector('#mail[aria-current=page]')
  await page.evaluate((dest) => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (msg) => {
      if (msg.op === 'moveDocuments') {
        window.releaseMove = () => send(msg)
        return
      }
      if (msg.op === 'destination') {
        native.dispatchEvent(
          new MessageEvent('message', { data: { id: msg.id, result: { path: dest, hash: '' } } }),
        )
        return
      }
      send(msg)
    }
  }, copy)
  await page.locator('#personal').press('F2')
  await page.locator('.treeRow input').fill('摘录')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !!window.releaseMove)
  await page.locator('.paper.read p').first().click()
  await page.keyboard.press('Control+Shift+s')
  await page.locator('.filename').filter({ hasText: '定稿.md' }).waitFor({ timeout: 3800 })
  await delay(530)
  const interim = JSON.parse(fs.readFileSync(state, 'utf8'))
  const uncommitted = interim.tree[0].children.find((e) => e.id === 'personal')
  assert.equal(uncommitted.name, '随笔')
  assert.equal(interim.records.u.path, before)
  await page.evaluate(() => window.releaseMove())
  await page.waitForFunction((file) => document.querySelector('#reading')?.title === file, after)
  await delay(460)
  found = await visible(page)
  console.log(
    'after rename',
    found.map((n) => path.basename(n)),
  )
  assert.equal(fs.readFileSync(original, 'utf8'), source)
  assert.equal(fs.readFileSync(copy, 'utf8'), source)
  assert.equal(fs.readFileSync(after, 'utf8'), '读书')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
const saved = JSON.parse(fs.readFileSync(state, 'utf8'))
const old = saved.tree[0].children.find((n) => n.id === 'imports').children[0]
console.log('original entry', path.basename(saved.records[old.doc].path))
const reopened = await launch([], path.relative(root, profile))
try {
  await reopened.page.waitForSelector('#mail')
  const list = await visible(reopened.page)
  console.log(
    'after restart',
    list.map((n) => path.basename(n)),
  )
  assert.deepEqual(found, [copy, after, original])
  assert.deepEqual(list, found)
  assert.equal(saved.records[old.doc].path, original)
  assert.deepEqual(reopened.errors, [])
} finally {
  await reopened.quit()
}
