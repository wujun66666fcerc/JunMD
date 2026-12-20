import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.join(root, 'home-'))
const name = path.basename(dir)
const profile = name + '/data'
fs.mkdirSync(path.join(dir, 'data'))
const settings = path.join(dir, 'data', 'workspace.json')
const setup = ['仅查看', '旧版根文档', '原有分类', '打开文件'].map((n) => {
  const f = path.join(dir, n + '.md')
  fs.writeFileSync(f, '# ' + n + '\n\n阅读本文。')
  return f
})
const records = Object.fromEntries(
  setup
    .slice(0, 3)
    .map((f, i) => [
      'd' + i,
      { id: 'd' + i, path: f, name: path.basename(f), tags: [], assets: [], notes: [] },
    ]),
)
const pane = {
  doc: 'd0',
  id: 'p',
  mode: 'read',
  outline: true,
  side: 'left',
  width: 414,
  past: [],
  future: [],
  memory: {},
  fold: [],
  spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
}
const db = {
  name: '科研',
  id: 'db',
  children: [{ name: '章节', id: 'folder', children: [{ id: 'node2', name: '', doc: 'd2', children: [] }] }],
}
fs.writeFileSync(
  settings,
  JSON.stringify({
    records,
    layout: { pane },
    active: 'p',
    started: true,
    library: true,
    version: 1,
    side: 'left',
    outer: true,
    width: 218,
    tree: [{ id: 'node1', name: '', doc: 'd1', children: [] }, db],
    unsaved: {},
  }),
)
let app = await launch([], profile)
try {
  const { page, delay } = app
  const row = (name) => page.locator('.treeRow').filter({ hasText: name })
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const labels = () => page.locator('.treeRow').allTextContents()
  await page.waitForSelector('.paper')
  assert.deepEqual(await labels(), ['Home', '仅查看.md', '旧版根文档.md', '科研', '章节', '原有分类.md'])
  await row('Home').click({ button: 'right' })
  assert.equal(await page.locator('.menu').getByText('从文档库移除').count(), 0)
  assert.equal(await page.locator('.menu').getByText('重命名').count(), 0)
  await page.keyboard.press('Escape')
  await row('Home').click()
  await page.evaluate((file) => {
    const orig = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (data) =>
      data.op === 'choose'
        ? chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: data.id, result: [file] } }))
        : orig(data)
  }, setup[3])
  await page.keyboard.press('Control+o')
  await row('打开文件.md').waitFor()
  assert.equal((await labels())[1], '打开文件.md')
  await row('打开文件.md').dragTo(row('章节'))
  await delay(520)
  assert.deepEqual(await labels(), [
    'Home',
    '仅查看.md',
    '旧版根文档.md',
    '科研',
    '章节',
    '打开文件.md',
    '原有分类.md',
  ])
  await row('章节').dragTo(row('科研'), { targetPosition: { x: 20, y: 2 } })
  await delay(520)
  assert.deepEqual(await page.locator('.treeRow.db').allTextContents(), ['Home', '章节', '科研'])
  await row('科研').dragTo(row('章节'))
  await delay(520)
  assert.deepEqual(await page.locator('.treeRow.db').allTextContents(), ['Home', '章节'])
  await btn('撤销移动').click()
  assert.deepEqual(await page.locator('.treeRow.db').allTextContents(), ['Home', '章节', '科研'])
  console.log('PASS legacy root migration, unmanaged open file, chooser, Home lock, demote/promote groups')
  const testDock = async (sel, x) => {
    const h = await page.locator(sel + ' > header strong').boundingBox()
    await page.mouse.move(h.x + 5, h.y + 6)
    await page.mouse.down()
    await page.mouse.move(x, h.y + 6, { steps: 10 })
    const slot = await page.locator('.dockZone.target').boundingBox()
    await page.mouse.up()
    await delay(240)
    const dest = await page.locator(sel).boundingBox()
    for (const k of ['x', 'width', 'y', 'height'])
      assert(Math.abs(slot[k] - dest[k]) <= 1, JSON.stringify({ slot, dest, sel, k, x }))
  }
  const w = await page.evaluate(() => innerWidth)
  await testDock('.outline', 30)
  await testDock('.library', w * 0.43)
  await testDock('.outline', w - 50)
  await testDock('.library', w - 44)
  await testDock('.outline', w - 56)
  await testDock('.library', 30)
  console.log('PASS all six dock previews match actual panels to 1 CSS pixel')
  await row('打开文件.md').click({ button: 'right' })
  await btn('从文档库移除').click()
  await btn('移除').click()
  await delay(600)
  assert.equal(await row('打开文件.md').count(), 0)
  await app.quit()
  app = await launch([], profile)
  await app.page.waitForSelector('.paper')
  assert.equal(await app.page.locator('.treeRow').filter({ hasText: '打开文件.md' }).count(), 0)
  assert.equal(await app.page.locator('.filename').innerText(), '打开文件.md')
  assert.deepEqual(app.errors, [])
  console.log('PASS intentional removal sticks after restart while document stays open')
} catch (e) {
  await app.shot('home-error')
  console.error(e)
  process.exitCode = 1
} finally {
  await app.quit()
}
