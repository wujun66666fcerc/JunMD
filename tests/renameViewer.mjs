import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'rename-viewer-'))
const file = (name) => path.join(dir, name)
fs.mkdirSync(file('profile'))
const profile = path.relative(root, file('profile'))
const name = '原稿.md'
const text = '\ufeff# 看图\r\n\r\n![插图|180](sample.svg)\r\n\r\n' + '段落\r\n\r\n'.repeat(60)
fs.writeFileSync(file(name), text)
fs.writeFileSync(file('另一篇.md'), '# 另一篇')
fs.writeFileSync(
  file('sample.svg'),
  fs.readFileSync('tests/sample.svg', 'utf8').replaceAll('="96"', '="1400"'),
)
const records = {}
const children = [name, '另一篇.md'].map((name, i) => {
  const id = 'doc' + i
  records[id] = { id, name, path: file(name), assets: [], notes: [], tags: [] }
  return { id: 'item' + i, doc: id, name: '', children: [] }
})
const tree = [{ id: 'junmd-home', name: 'Home', children: [{ id: 'folder', name: '收藏', children }] }]
const state = file('profile/workspace.json')
fs.writeFileSync(state, JSON.stringify({ version: 1, tree, records, width: 224 }))
const { page, delay, shot, quit, errors } = await launch([file(name)], profile)
const row = page.locator('#item0'),
  folder = page.locator('#folder'),
  input = page.locator('.treeRow input')
const key = (key) => page.keyboard.press(key)
const image = page.locator('.lightbox img')
const near = (a, b) => assert(Math.abs(a - b) < 1, a + ' vs ' + b)
try {
  await page.setViewportSize({ width: 1000, height: 680 })
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth === 1400)
  await page.evaluate(() => {
    window.operations = []
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op === 'rename') operations.push(msg.name)
      if (msg.op !== 'copy') return send(msg)
      operations.push(msg)
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: msg.id, result: true } }))
    }
  })
  await folder.dblclick()
  await input.fill('旅行')
  await page.locator('.paper h1').click()
  assert.equal(await folder.innerText(), '旅行')
  await row.dblclick()
  await input.fill('点击保存')
  await page.locator('.scroll').click({ position: { x: 4, y: 14 } })
  await row.filter({ hasText: '点击保存.md' }).waitFor()
  assert(fs.existsSync(file('点击保存.md')))
  await row.dblclick()
  await input.fill('回车保存')
  const start = performance.now()
  await key('Enter')
  await row.filter({ hasText: '回车保存.md' }).waitFor()
  console.log('Enter to visible name (ms)', Math.round(performance.now() - start))
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(fs.readFileSync(file('回车保存.md'), 'utf8'), text)
  assert(!fs.existsSync(file(name)) && !fs.existsSync(file('点击保存.md')))
  assert.deepEqual(await page.evaluate(() => operations), ['点击保存', '回车保存'])

  await page.locator('.photo img').dblclick()
  await image.waitFor()
  const initial = await image.boundingBox()
  const pointer = { x: 610, y: 260 }
  await page.mouse.move(pointer.x, pointer.y)
  await page.mouse.wheel(0, -120)
  await page.waitForFunction(
    (w) => document.querySelector('.lightbox img').getBoundingClientRect().width > w,
    initial.width,
  )
  const zoomed = await image.boundingBox()
  await page.mouse.down()
  await page.mouse.move(pointer.x + 90, pointer.y + 70, { steps: 6 })
  await page.mouse.up()
  await delay(100)
  const moved = await image.boundingBox()
  const controls = await image.evaluate((el) => ({
    draggable: el.draggable,
    cursor: getComputedStyle(el).cursor,
    overflow: getComputedStyle(el.parentNode).overflow,
  }))
  await image.click({ button: 'right' })
  const menu = page.locator('.menu').getByText('复制图片')
  await menu.waitFor()
  console.log(
    'Viewer',
    controls,
    'displacement',
    moved.x - zoomed.x,
    moved.y - zoomed.y,
    'copy menu',
    await menu.count(),
  )
  await shot('viewer-pan')
  assert.deepEqual(await page.evaluate(() => operations), ['点击保存', '回车保存'])
  assert.equal(controls.draggable, false)
  assert.equal(controls.cursor, 'grab')
  assert(['hidden', 'clip'].includes(controls.overflow))
  near(zoomed.x + ((pointer.x - initial.x) * zoomed.width) / initial.width, pointer.x)
  near(zoomed.y + ((pointer.y - initial.y) * zoomed.height) / initial.height, pointer.y)
  near(moved.x - zoomed.x, 90)
  near(moved.y - zoomed.y, 70)
  await menu.click()
  await key('Control+c')
  const copies = await page.evaluate(() => operations.slice(2))
  assert.equal(copies.length, 2)
  for (const copy of copies) {
    assert.deepEqual(copy.images, [file('sample.svg')])
    assert.equal(copy.doc, 'doc0')
    assert.equal(copy.markup, '![插图|180](sample.svg)')
  }
  const reset = page.locator('.lightbox .pop button').filter({ hasText: '%' })
  await reset.click()
  assert.deepEqual(await image.boundingBox(), initial)
  await key('Control+c')
  assert.equal(await page.evaluate(() => operations.length), 5, 'copy after resetting the zoom')
  // Cancelling moves the image back. Release may now land on the backdrop.
  await page.mouse.move(500, 340)
  await page.mouse.down()
  await page.mouse.move(100, 100)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert(await image.isVisible(), 'releasing a cancelled pan must not dismiss the viewer')
  assert.deepEqual(await image.boundingBox(), initial)
  await page.mouse.move(500, 340)
  await page.mouse.down()
  await page.mouse.move(380, 280)
  await key('Escape')
  await page.mouse.up()
  assert.deepEqual(await image.boundingBox(), initial)
  await page.mouse.down()
  await page.mouse.move(270, 240)
  await page.mouse.up()
  near((await image.boundingBox()).x, initial.x - 110)
  await reset.click()
  await image.dblclick()
  near((await image.boundingBox()).width, initial.width * 2)
  await page.mouse.move(500, 340)
  await page.mouse.down()
  await page.mouse.move(390, 415, { steps: 6 })
  await page.mouse.up()
  const enlarged = await image.boundingBox()
  near(enlarged.x + enlarged.width / 2, 390)
  near(enlarged.y + enlarged.height / 2, 415)
  assert.equal(await image.evaluate((el) => el.parentNode.scrollTop), 0)
  await image.dblclick()
  assert.deepEqual(await image.boundingBox(), initial)
  await image.click({ button: 'right' })
  await key('Escape')
  assert.equal(await menu.count(), 0)
  assert(await image.isVisible())
  await key('Escape')
  assert.equal(await image.count(), 0)
  await page.locator('.photo img').dblclick()
  await image.waitFor()
  await page.mouse.click(28, 42)
  await image.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.scroll').evaluate((el) => el.scrollTop), 0)
  console.log('PASS pointer zoom, pan, reset, cancel, context menu and copy payload')
  for (const [value, finish] of [
    ['放弃', 'Escape'],
    ['   ', 'Enter'],
    ['回车保存', 'Enter'],
  ]) {
    await row.press('F2')
    await input.fill(value)
    await key(finish)
    await input.waitFor({ state: 'detached' })
  }
  assert.equal(await page.evaluate(() => operations.length), 5)
  await row.dblclick()
  await input.fill('另一篇')
  await key('Enter')
  await page.locator('.toast').filter({ hasText: '同名' }).waitFor()
  assert.equal(fs.readFileSync(file('另一篇.md'), 'utf8'), '# 另一篇')
  fs.writeFileSync(file('本地.md'), '未入库')
  for (const [name, message] of [
    ['本地', '已有同名文件'],
    ['无效?', '文件名无效'],
  ]) {
    await row.press('F2')
    await input.fill(name)
    await page.locator('.paper h1').click()
    await page.locator('.toast').filter({ hasText: message }).waitFor()
  }
  assert.equal(fs.readFileSync(file('本地.md'), 'utf8'), '未入库')
  assert.equal(fs.readFileSync(file('回车保存.md'), 'utf8'), text)
  await delay(520)
  const workspace = JSON.parse(fs.readFileSync(state))
  assert.equal(workspace.records.doc0.path, file('回车保存.md'))
  assert.equal(workspace.tree[0].children[0].name, '旅行')
  console.log('PASS rename, cancel, unchanged, collision, persisted paths, BOM and CRLF')
  // Delay just the move. A save issued in the meantime must follow the new name.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.writes = []
    chrome.webview.postMessage = (msg) => {
      if (msg.op === 'save') writes.push(msg.path)
      if (msg.op === 'rename') window.releaseMove = () => send(msg)
      else send(msg)
    }
  })
  await row.press('F2')
  await input.fill('新文件')
  await input.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })),
  )
  assert(await input.isVisible())
  await key('Enter')
  await page.waitForFunction(() => window.releaseMove)
  await page.locator('.paper h1').dblclick()
  await page.waitForSelector('.live')
  await key('End')
  await page.keyboard.insertText('现场')
  await key('Control+s')
  assert.deepEqual(await page.evaluate(() => writes), [])
  await page.evaluate(() => releaseMove())
  await row.filter({ hasText: '新文件.md' }).waitFor()
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.deepEqual(await page.evaluate(() => writes), [file('新文件.md')])
  assert.equal(fs.readFileSync(file('新文件.md'), 'utf8'), text.replace('看图', '看图现场'))
  assert(!fs.existsSync(file('回车保存.md')))
  assert.deepEqual(errors, [])
  console.log('PASS IME confirmation and delayed rename followed by a save on the new path')
} finally {
  await quit()
}
