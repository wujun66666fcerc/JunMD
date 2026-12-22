import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'formula-move-'))
const file = path.join(dir, '公式行距.md')
const head = '1. 大\n   1. 大厂\n- 撒陈先生\n  - 的撒'
const formula = '$$x*x$$'
const source = head + '\n\n1啊\n' + formula + '\n$$1$$\n收尾'
const up = head + '\n' + formula + '\n1啊\n$$1$$\n收尾'
const down = head + '\n\n1啊\n$$1$$\n' + formula + '\n收尾'
const crlf = (s) => s.replaceAll('\n', '\r\n')
fs.writeFileSync(file, crlf(source))
const { page, errors, delay, quit, shot } = await launch([file], path.basename(dir) + '/data')
const object = page.locator('.formula [data-formula*="x*x"]')
const marker = page.locator('.dropLine')
const word = (t) => page.getByText(t, { exact: true }).first()
const settle = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const press = async (key) => {
  await page.keyboard.press(key)
  await settle()
}
async function check(expected) {
  await press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8'), crlf(expected))
  assert.equal(await marker.isVisible(), false)
  assert.equal(await page.locator('.paper .mdLine:not(.afterBlock)').count(), 0)
  assert.equal(await page.locator('.paper .formula:visible').count(), 2, 'both equations must stay rendered')
  assert.equal(await page.locator('.paper li').count(), 4)
  assert.equal(await page.locator('.paper li li').count(), 2)
  assert.equal(await page.locator('.paper li').filter({ hasText: '1啊' }).count(), 0)
  const gaps = await page.locator('.paper').evaluate((p) => {
    const rows = [...p.querySelectorAll('li li,p,.formula')].map((el) => el.getBoundingClientRect())
    return rows.slice(2).map((r, i) => r.top - rows[i + 1].bottom)
  })
  assert(gaps.length === 4 && gaps.every((n) => Math.abs(n) < 1), JSON.stringify(gaps))
}
async function drag(el, after = false, hold = 0, cancel = false) {
  const a = await object.boundingBox(),
    b = await el.boundingBox()
  const x = a.x + a.width / 2,
    y = a.y + a.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * (after ? 0.8 : 0.2), { steps: 5 })
  await settle()
  assert.equal(await marker.isVisible(), el !== object)
  if (hold) {
    const top = await marker.boundingBox()
    const disk = fs.readFileSync(file, 'utf8')
    await delay(hold)
    assert.deepEqual(await marker.boundingBox(), top)
    assert.deepEqual(await object.boundingBox(), a)
    assert.equal(fs.readFileSync(file, 'utf8'), disk)
    assert.equal(await page.locator('.paper .mdLine:not(.afterBlock)').count(), 0)
  }
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await settle()
}
try {
  await page.setViewportSize({ width: 1380, height: 780 })
  await object.waitFor()
  await check(source)
  await drag(word('1啊'), false, 600)
  await check(up)
  await drag(object, true, 250)
  await check(up)
  await drag(word('收尾'), false, 0, true)
  await check(up)
  await press('Control+z')
  await check(source)
  await press('Control+y')
  await check(up)
  await press('Control+e')
  await page.waitForSelector('.paper.read')
  await check(up)
  console.log('PASS stationary hover, own boundary, cancellation, undo/redo, read and live spacing')
  for (let i = 0; i < 10; i++) {
    await drag(word('收尾'))
    await check(down)
    await drag(i % 2 ? word('1啊') : word('的撒'), i % 2 === 0)
    await check(up)
  }
  console.log('PASS 20 moves between list and paragraph with CRLF and exact row geometry')
  await drag(page.locator('.formula [data-formula="1"]'))
  await check(source)
  await drag(word('收尾'), true)
  await check(head + '\n\n1啊\n$$1$$\n收尾\n' + formula)
  await drag(word('1啊'))
  await check(up)
  console.log('PASS adjacent formulas, EOF without newline, return to list')

  const multi = path.join(dir, '多行公式.md')
  const block = '$$\nx*x\n$$'
  const list = '- 父项\n  - 子甲\n  - 子乙'
  const end = '\n\n正文\n\n\n收尾'
  const initial = block + '\n' + list + end
  fs.writeFileSync(multi, initial)
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    multi,
  )
  await word('子乙').waitFor()
  const verify = async (expected, inside) => {
    await press('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    assert.equal(fs.readFileSync(multi, 'utf8'), expected)
    assert.equal(await page.locator('.paper li li').count(), 2)
    assert.equal(await page.locator('.paper li .formula').count(), Number(inside))
    // The two authored rows between ordinary paragraphs survive the move.
    assert.equal(await page.locator('.paper .mdLine:not(.afterBlock)').count(), 2)
    assert(await object.isVisible())
  }
  await drag(word('子乙'))
  const nested = '- 父项\n  - 子甲\n  $$\n  x*x\n  $$\n  - 子乙' + end
  await verify(nested, true)
  await drag(word('正文'))
  await verify(list + '\n' + block + end.slice(1), false)
  await press('Control+z')
  await verify(nested, true)
  await press('Control+z')
  await verify(initial, false)
  assert.deepEqual(errors, [])
  console.log('PASS multiline formula inside nested list, back out, preserve authored spacing and undo twice')
} catch (e) {
  console.error('source', JSON.stringify(fs.readFileSync(file, 'utf8')))
  await shot('formula-move-failure')
  throw e
} finally {
  await quit()
}
