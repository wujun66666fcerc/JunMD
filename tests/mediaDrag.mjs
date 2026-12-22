import { launch, root, traceGrip } from './driver.mjs'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import fs from 'node:fs'
import path from 'node:path'
const dir = fs.mkdtempSync(path.join(root, 'move-'))
const file = path.join(dir, '图文.md')
const pic = '![图片|120](a.png)'
const eq = '$a+b$'
const block = '$$E=mc^2$$'
const long = '超长折行'.repeat(13) + '终点字ABCD'
const source = [
  '# 示例',
  '- 上面\n  - 上层\n    1. 字母abcd汉字\n    2. 第二\n    3. \n  - 下层\n- 下一行',
  '前面 **重复文字** 后面',
  '上行\n下行文字',
  '甲乙' + eq + '末尾',
  long,
  block,
  pic,
  '下面末行 ``codeABC``',
  '| 列 | 第二列 |\n| --- | --- |\n| 单元格 | 结束 |',
].join('\n\n')
fs.writeFileSync(file, source)
fs.writeFileSync(path.join(dir, 'a.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const { page, errors, delay, quit, shot } = await launch([file], path.basename(dir) + '/data')
const read = () => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const marker = page.locator('.dropLine')
const image = page.locator('.photo')
const formula = page.locator('.formula')
const inline = page.locator('.inlineFormula')
const settle = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const press = async (key) => {
  await page.keyboard.press(key)
  await settle()
}
const save = async () => {
  await press('Control+s')
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
}
async function point(word, i) {
  return page.locator('.paper').evaluate(
    (paper, [word, i]) => {
      if (!word) {
        const el = paper.querySelector('[data-empty-at]')
        const b = el.getBoundingClientRect()
        return [b.left - 6, b.top + b.height / 2, b.left]
      }
      const w = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT)
      while (w.nextNode()) {
        const n = w.currentNode,
          start = n.data.indexOf(word)
        if (start === -1) continue
        const r = document.createRange()
        r.setStart(n, start + i)
        r.collapse(true)
        const b = r.getBoundingClientRect()
        return [b.left + 0.25, b.top + b.height / 2, b.left]
      }
      throw Error(word)
    },
    [word, i],
  )
}
async function take(el) {
  const b = await el.boundingBox()
  assert(b, 'expected visible media in ' + el)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
}
let worst = 0,
  checks = 0
async function aim(word, i) {
  const [x, y, expected] = await point(word, i)
  await page.mouse.move(x, y)
  await settle()
  const snap = await marker.evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { x: b.left, y: b.top, w: b.width, h: b.height, at: Number(el.dataset.at) }
  })
  const at = word ? source.indexOf(word) + i : source.indexOf('3. ') + 3
  const info = JSON.stringify({ word, i, x, y, expected, at, snap })
  assert.equal(snap.at, at, info)
  assert(snap.w === 2 && y >= snap.y - 1 && y <= snap.y + snap.h + 1, info)
  worst = Math.max(worst, Math.abs(snap.x - expected))
  assert(worst < 1.1, info)
  checks++
  return at
}
async function verify(expected) {
  await save()
  assert.equal(read(), expected)
  assert.equal(await image.count(), 1)
  assert.equal(await marker.isVisible(), false)
}
try {
  // Keep the table outside the edge-scroll band even with all authored
  // blank rows present. This checks a stationary glyph against its caret.
  await page.setViewportSize({ width: 1510, height: 1220 })
  await page.waitForSelector('.photo img')
  await page.waitForSelector('.formula .katex')
  await traceGrip(page)
  await delay(220)
  assert((await point('单元格', 2))[1] < 1220 - 88)
  // Track the same row from the marker, including the whole indent.
  // A code span is atomic even when the opening fence has two backticks.
  for (const live of [false, true]) {
    if (live) await press('Control+e')
    await take(image)
    const misses = []
    for (const [word, i, dx, expect] of [
      ['上面', 0, -14, source.indexOf('上面')],
      ['第二', 0, -11, source.indexOf('第二')],
      ['第二', 0, -54, source.indexOf('第二')],
      ['上层', 0, -23, source.indexOf('上层')],
      ['codeABC', 1, 0, source.indexOf('codeABC') - 2],
      ['codeABC', 6, 0, source.indexOf('codeABC') + 9],
      ['甲乙', 1, 0, source.indexOf('甲乙') + 1],
    ]) {
      const [x, y] = await point(word, i)
      await page.mouse.move(x + dx, y)
      await settle()
      const result = await marker.evaluate((el) => [
        el.hidden ? undefined : Number(el.dataset.at),
        el.getBoundingClientRect().left,
      ])
      if (result[0] !== expect) misses.push({ live, word, i, dx, expect, result })
    }
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.deepEqual(misses, [])
    console.log('PASS list gutter and inline code edges', live ? 'live' : 'read')
  }
  await press('Control+e')
  assert.equal(await page.locator('.photo.selected').count(), 0)
  for (const [obj, token, word, index] of [
    [image, pic, '字母abcd汉字', 4],
    [image, pic, '', 0],
    [image, pic, '第二', 0],
    [image, pic, '下一行', 3],
    [inline, eq, '重复文字', 1],
    [image, pic, '下行文字', 1],
    [image, pic, '单元格', 2],
    [image, pic, '终点字ABCD', 4],
  ]) {
    await take(obj)
    for (const [name, offset] of [
      ['上面', 1],
      ['上层', 0],
      ['字母abcd汉字', 3],
      ['第二', 1],
      ['', 0],
      ['下层', 2],
      ['下一行', 0],
      ['上行', 1],
      ['下行文字', 1],
    ])
      await aim(name, offset)
    const at = await aim(word, index)
    await page.mouse.up()
    await page.waitForSelector('.paper.live')
    const insert = word === '单元格' ? token.replace('|', '\\|') : token
    const removed = token === eq ? eq : pic + '\n'
    const rest = source.replace(removed, '')
    const dest = at < source.indexOf(removed) ? at : at - removed.length
    const expected = rest.slice(0, dest) + insert + rest.slice(dest)
    await verify(expected)
    if (word === '单元格') assert.equal(await page.locator('td .photo').count(), 1)
    await press('Control+z')
    await verify(source)
  }
  console.log(
    'PASS unselected body pickup, nested, empty, CJK and latin, wraps, formatted text, table and exact undo',
    { checks, worst },
  )
  const handle = formula.locator('.formulaGrip')
  await handle.press('ArrowUp')
  const zoom = () => handle.getAttribute('aria-valuenow')
  assert.equal(await zoom(), '105')
  await take(formula)
  const [x, y] = await point('上面', 1)
  await page.mouse.move(x, y - 5)
  await settle()
  assert((await marker.boundingBox()).width > 20)
  await page.mouse.up()
  const moved = source.replace(block + '\n', '').replace('- 上面', () => block + '\n- 上面')
  await verify(moved)
  assert.equal(await zoom(), '105')
  assert(await formula.isVisible())
  await press('Control+z')
  await verify(source)
  assert.equal(await zoom(), '105')
  assert(await formula.isVisible())
  await press('Control+y')
  await verify(moved)
  assert.equal(await zoom(), '105')
  await press('Control+z')
  await verify(source)
  // Release immediately, before the queued preview frame has run.
  await take(image)
  const [px, py] = await point('末尾', 1)
  await page.mouse.move(px, py)
  await page.mouse.up()
  await verify(source.replace(pic + '\n', '').replace('末尾', '末' + pic + '尾'))
  assert.equal(await zoom(), '105')
  await press('Control+z')
  await verify(source)
  assert.equal(await zoom(), '105')
  await take(inline)
  await aim('甲乙', 1)
  await page.mouse.up()
  await verify(source.replace('甲乙' + eq, () => '甲' + eq + '乙'))
  await press('Control+z')
  await verify(source)
  await image.locator('img').click()
  assert.equal(await image.locator('[data-corner]:visible').count(), 4)
  await take(image)
  await aim('上层', 1)
  assert.equal(await page.locator('.heldGrip').count(), 0)
  await page.mouse.up()
  await verify(source.replace(pic + '\n', '').replace('上层', '上' + pic + '层'))
  await press('Control+z')
  await verify(source)
  console.log('PASS same-line move, selected image body, immediate release, zoom through undo and redo')
  for (const obj of [image, inline, formula]) {
    await take(obj)
    const [a, b] = await point('第二', 1)
    await page.mouse.move(a, b)
    await settle()
    assert(await marker.isVisible())
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await verify(source)
    await take(obj)
    await page.mouse.move(15, 10)
    await page.mouse.up()
    await verify(source)
  }
  assert.deepEqual(errors, [])
  console.log('PASS display equation block move, Esc and release outside roll back for 3 types')
  const nested = path.join(dir, '含公式的列表.md')
  const fixture = '起点\n\n- 前\n- ' + block + '\n- 后'
  fs.writeFileSync(nested, fixture)
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    nested,
  )
  await page.waitForSelector('li .formula')
  await handle.press('ArrowUp')
  await take(formula)
  const [left, top] = await point('起点', 1)
  await page.mouse.move(left, top - 4)
  await page.mouse.up()
  await save()
  assert.equal(fs.readFileSync(nested, 'utf8'), block + '\n' + fixture.replace(block, ''))
  assert.equal(await zoom(), '105')
  await press('Control+z')
  await save()
  assert.equal(fs.readFileSync(nested, 'utf8'), fixture)
  assert.equal(await zoom(), '105')
  console.log('PASS move nested formula without lifting the list marker')
} catch (e) {
  console.error(e)
  console.error(await page.evaluate(() => [window.gripTrace, document.querySelector('.dropLine')?.outerHTML]))
  await shot('media-failure')
  throw e
} finally {
  await quit()
}
