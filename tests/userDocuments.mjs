import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'userDocuments-'))
const profile = path.join(dir, 'profile')
const home = path.join(profile, 'UserData', 'Home')
const folder = path.join(home, '笔记')
const album = path.join(profile, 'UserData', '资料')
const inside = path.join(folder, '手动放入.md')
const outside = path.join(dir, '外部原件.md')
const original = '\ufeff第一行\r\n第二行\n末尾\r\n'
fs.mkdirSync(folder, { recursive: true })
const records = {}
const children = [inside, outside].map((file, i) => {
  fs.writeFileSync(file, original)
  const id = 'doc' + i
  records[id] = { id, path: file, name: path.basename(file), tags: [], assets: [], notes: [] }
  return { id: 'entry' + i, name: '', doc: id, children: [] }
})
const tree = [
  { id: 'junmd-home', name: 'Home', children: [{ id: 'notes', name: '笔记', children }] },
  { id: 'album', name: '资料', children: [] },
]
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(state, JSON.stringify({ version: 1, records, tree, width: 260 }))
const app = await launch([outside], path.relative(root, profile))
const { page, shot, rpc, delay } = app
const key = (key) => page.keyboard.press(key)
const notes = page.locator('#notes')
const file = '新建文档.md'
const row = page.locator('.treeRow[aria-current="page"]')
async function located(file) {
  await page.waitForFunction(
    (target) => document.querySelector('.treeRow[aria-current="page"]')?.title === target,
    file,
  )
  assert(fs.existsSync(file))
}
async function drag(from, to) {
  const a = await from.boundingBox(),
    b = await to.boundingBox()
  await page.mouse.move(a.x + 90, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 90, b.y + b.height / 2, { steps: 5 })
  await delay(160)
  await page.mouse.up()
}
const saved = () => page.waitForSelector('.filename[data-save-state=saved]')
const create = async () => {
  await notes.click({ button: 'right' })
  await page.locator('.menu').getByText('新建文档').click()
  await page.waitForSelector('.paper.live:focus')
}
const slot = async () => {
  const name = path.basename(path.dirname(await row.getAttribute('title')))
  assert.match(name, /^doc-[a-f0-9]{32}$/)
  return name
}
let renamed
try {
  await page.waitForSelector('.paper.read')
  await create()
  const one = await slot()
  renamed = path.join(album, '随笔', one, file)
  await located(path.join(folder, one, file))
  await page.keyboard.insertText('第一段')
  await key('Control+s')
  await saved()
  await create()
  const second = '新建文档 (2).md'
  const two = await slot()
  await located(path.join(folder, two, second))
  await page.keyboard.insertText('第二段')
  await key('Control+s')
  await saved()
  await row.press('F2')
  await page.locator('.treeRow input').fill('例子')
  await key('Enter')
  await located(path.join(folder, two, '例子.md'))
  await page.locator('.treeRow').filter({ hasText: file }).click()
  await located(path.join(folder, one, file))
  await notes.press('F2')
  await page.locator('.treeRow input').fill('随笔')
  await key('Enter')
  const current = path.join(home, '随笔', one, file)
  await located(current)
  assert.equal(fs.readFileSync(path.join(home, '随笔', two, '例子.md'), 'utf8'), '第二段')
  assert(!fs.existsSync(path.join(folder, one, file)))
  assert.deepEqual(fs.readdirSync(folder), [path.basename(inside)])
  assert.equal(fs.readFileSync(inside, 'utf8'), original)
  assert.equal(fs.readFileSync(outside, 'utf8'), original)
  console.log('PASS create, duplicate names, nested rename and imported files inside and outside UserData')
  const conflict = path.join(album, '随笔', two, '例子.md')
  fs.mkdirSync(path.dirname(conflict), { recursive: true })
  fs.writeFileSync(conflict, original)
  await drag(notes, page.locator('#album'))
  await page.getByText(/目标目录已有同名文件/).waitFor()
  await located(current)
  assert(!fs.existsSync(renamed))
  assert.equal(fs.readFileSync(conflict, 'utf8'), original)
  fs.renameSync(path.dirname(conflict), path.dirname(conflict) + '.keep')
  await drag(notes, page.locator('#album'))
  await located(renamed)
  assert.equal(fs.readFileSync(renamed, 'utf8'), '第一段')
  assert(!fs.existsSync(current))
  assert(!fs.existsSync(path.dirname(current)))
  await shot('managed-tree')
  await page.getByRole('button', { name: '撤销移动' }).click()
  await located(current)
  assert(!fs.existsSync(renamed))
  await key('Control+e')
  await page.locator('.live p').click()
  await key('End')
  await page.keyboard.insertText('，继续')
  // A late save on the old name must finish before native movement.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'save') return send(msg)
      chrome.webview.postMessage = send
      window.completeSave = () => send(msg)
    }
  })
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saving]')
  await drag(row, page.locator('#album'))
  const direct = path.join(album, one, file)
  assert(!fs.existsSync(direct))
  await page.evaluate(() => window.completeSave())
  await located(direct)
  await key('Control+s')
  await saved()
  assert.equal(fs.readFileSync(direct, 'utf8'), '第一段，继续')
  await page.getByRole('button', { name: '撤销移动' }).click()
  await located(current)
  await drag(notes, page.locator('#album'))
  await located(renamed)
  assert.equal(fs.readFileSync(renamed, 'utf8'), '第一段，继续')
  assert.equal(fs.readFileSync(outside, 'utf8'), original)
  assert.equal(fs.readFileSync(inside, 'utf8'), original)
  console.log('PASS conflict leaves both originals, folder and individual drag, edit, save and undo')
  await key('Control+/')
  await page.waitForSelector('.writer:focus')
  await key('Control+End')
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData(
      'text/html',
      '<img alt="图" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=">',
    )
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  })
  await page.waitForFunction(() => document.querySelector('.writer').value.includes('img/jun-'))
  await key('Control+s')
  await saved()
  const withImage = fs.readFileSync(renamed, 'utf8')
  const asset = withImage.match(/jun-\w+\.png/)[0]
  const originalImage = fs.readFileSync(path.join(path.dirname(renamed), 'img', asset))
  // The committed row and Undo can be visible before the workspace write
  // completes. Clicking immediately must not lose the user's request.
  await page.evaluate(() => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    let moving = false
    native.postMessage = (msg) => {
      if (msg.op === 'moveDocuments') moving = true
      if (moving && msg.op === 'state') {
        native.postMessage = send
        return setTimeout(() => send(msg), 500)
      }
      send(msg)
    }
  })
  await drag(row, page.locator('#junmd-home'))
  await located(path.join(home, one, file))
  assert.deepEqual(fs.readFileSync(path.join(home, one, 'img', asset)), originalImage)
  assert(!fs.existsSync(path.dirname(renamed)))
  assert.equal(fs.readFileSync(path.join(home, one, file), 'utf8'), withImage)
  await page.getByRole('button', { name: '撤销移动' }).click()
  await located(renamed).catch(async (e) => {
    console.error(
      'Undo failed',
      await page.locator('.toast').allTextContents(),
      await row.getAttribute('title'),
    )
    throw e
  })
  await key('Control+/')
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth === 1)
  console.log('PASS relative image remains visible, original references and Markdown preserved')
  await assert.rejects(rpc('createDocument', { folders: ['Home', '..', '越界'] }))
  await assert.rejects(
    rpc('moveDocuments', {
      moves: [{ path: outside, folders: ['Home'], dest: path.join(home, path.basename(outside)) }],
    }),
  )
  const junction = path.join(home, '联接')
  fs.symlinkSync(dir, junction, 'junction')
  try {
    await assert.rejects(rpc('createDocument', { folders: ['Home', '联接'] }))
    assert(!fs.existsSync(path.join(dir, file)))
  } finally {
    fs.unlinkSync(junction)
  }
  assert.deepEqual(app.errors, [])
  await delay(600)
} finally {
  await app.quit()
}
const reopened = await launch([], path.relative(root, profile))
try {
  await reopened.page.locator('.paper.read').getByText('第一段，继续').first().waitFor()
  await reopened.page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth === 1)
  assert.equal(await reopened.page.locator('[aria-current=page].treeRow').getAttribute('title'), renamed)
  assert.deepEqual(reopened.errors, [])
  console.log('PASS containment, junction rejection, persisted paths and reopened text')
} finally {
  await reopened.quit()
}
