import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'tail-'))
fs.writeFileSync(path.join(dir, 'window'), '10,10,740,495,0')
const records = {}
function doc(id, name) {
  const file = path.join(dir, name + '.md')
  fs.writeFileSync(file, '# ' + name + '\n\n周末的读书笔记。')
  records[id] = { id, name: path.basename(file), path: file, tags: [], notes: [], assets: [] }
  return { id, doc: id, name: '', children: [] }
}
const folder = (id, name, ...children) => ({ id, name, children })
const home = 'junmd-home'
const tree = [
  folder(
    home,
    'Home',
    folder(
      'album',
      '新建文件夹',
      doc('fresh', '新建文档'),
      doc('long', '春日旅行手记、沿途风景与行前准备清单'),
    ),
  ),
]
const workspace = path.join(dir, 'workspace.json')
fs.writeFileSync(
  workspace,
  JSON.stringify({ version: 1, library: true, width: 242, outer: true, tree, records }),
)
const { page, quit, delay, shot, errors } = await launch([records.fresh.path], path.basename(dir))
const row = (id) => page.locator('#' + id)
const carry = page.locator('.treeCarry')
const drop = page.locator('.treeStage .previewDrop')
const aim = async (x, y) => {
  await page.mouse.move(x, y)
  await page.evaluate(() => new Promise(requestAnimationFrame))
}
const grab = async (id) => {
  const r = await row(id).boundingBox()
  await page.mouse.move(r.x + 100, r.y + 16)
  await page.mouse.down()
  await aim(r.x + 112, r.y + 16)
}
try {
  await page.setViewportSize({ width: 1140, height: 680 })
  await page.waitForSelector('.paper h1')
  await delay(380)
  const last = await row('long').boundingBox()
  const x = Math.round(last.x + 75),
    y = Math.round(last.y + last.height)
  const reset = async () => {
    await page.getByRole('button', { name: '撤销移动' }).click()
    await page.waitForSelector('#long[aria-level="3"]')
  }
  const check = async (id, x, y) => {
    const r = await carry.boundingBox()
    assert(r)
    assert(
      Math.abs(r.x + r.width / 2 - x) < 0.1 && Math.abs(r.y + r.height / 2 - y) < 0.1,
      JSON.stringify({ x, y, r }),
    )
    const style = await carry.evaluate((el, id) => {
      const css = getComputedStyle(el)
      const source = document.getElementById(id)
      const label = (node) => {
        const span = node.querySelector(':scope > span'),
          s = getComputedStyle(span)
        const icon = node.querySelector(':scope > svg:last-of-type')
        return [
          s.fontFamily,
          s.fontSize,
          s.fontWeight,
          s.lineHeight,
          span.textContent,
          icon.getAttribute('class'),
          icon.getBoundingClientRect().width,
        ]
      }
      return {
        body: css.backgroundColor,
        border: css.borderWidth,
        shadow: css.boxShadow,
        outline: getComputedStyle(source).outlineStyle,
        source: label(source),
        copy: label(el),
      }
    }, id)
    assert.deepEqual(style.source, style.copy)
    assert.equal(style.shadow, 'none')
    assert.equal(style.border, '0px')
    assert.equal(style.body, 'rgba(0, 0, 0, 0)')
    assert.equal(style.outline, 'none')
  }
  const file = records.long.path
  const original = fs.readFileSync(file, 'utf8')
  await grab('long')
  for (const gap of [-6, 0, 12, 35, 70, 100, 70]) {
    await aim(x, y + gap)
    await check('long', x, y + gap)
    assert.equal(await drop.getAttribute('data-level'), '2')
  }
  await shot('tail-centered')
  const dest = await drop.boundingBox()
  await page.mouse.up()
  await delay(600)
  assert.deepEqual(await row('long').boundingBox(), dest)
  const saved = JSON.parse(fs.readFileSync(workspace)).tree[0].children
  assert.deepEqual(
    saved.map((n) => n.id),
    ['album', 'long'],
  )
  assert.deepEqual(
    saved[0].children.map((n) => n.id),
    ['fresh'],
  )
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  await reset()
  console.log(
    'PASS centered transparent label, original font and icon, last child becomes sibling of its parent, preview, persisted tree and undo',
  )
  await grab('long')
  await aim(x, y + 15)
  await aim(x, y + 145)
  assert.equal(await drop.count(), 0)
  await page.mouse.up()
  assert.equal(await row('long').getAttribute('aria-level'), '3')
  assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  assert.equal(await carry.count(), 0)
  await grab('fresh')
  await aim(x, y + 70)
  await check('fresh', x, y + 70)
  assert.equal(await drop.getAttribute('data-level'), '2')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await row('fresh').getAttribute('aria-level'), '3')
  await row('fresh').click()
  await row('long').click({ modifiers: ['Control'] })
  await grab('long')
  await aim(x + 60, y + 30)
  await check('long', x + 60, y + 30)
  assert.deepEqual(await drop.evaluateAll((els) => els.map((el) => [el.dataset.entry, el.dataset.level])), [
    ['fresh', '2'],
    ['long', '2'],
  ])
  await page.mouse.up()
  assert.deepEqual(
    await page.locator('.treeRow[aria-level="2"]').evaluateAll((els) => els.map((el) => el.id)),
    ['album', 'fresh', 'long'],
  )
  await reset()
  console.log('PASS distant blank cancels, active item, Escape, multi-selection to Home end')
  await page.locator('.library [aria-label="切换停靠侧"]').click()
  await delay(130)
  const right = await row('long').boundingBox()
  await grab('long')
  const rx = Math.round(right.x + 120)
  await aim(rx, y + 72)
  await check('long', rx, y + 72)
  await page.mouse.up()
  assert.equal(await row('long').getAttribute('aria-level'), '2')
  await reset()
  await grab('album')
  await aim(rx, y + 28)
  await check('album', rx, y + 28)
  await page.mouse.up()
  assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS right dock centering, folder carry, dropping back into the original position is a no-op')
} catch (err) {
  await shot('tail-failure')
  throw err
} finally {
  await quit()
}
