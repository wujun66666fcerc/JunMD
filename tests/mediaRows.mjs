import { launch, root } from './driver.mjs'
import { Resvg } from '@resvg/resvg-js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'media-rows-'))
fs.writeFileSync(path.join(dir, 'a.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const picture = '![图|100](a.png)'
const objects = [
  ['$$x*x$$', '.formula'],
  [picture, '.photo'],
  ['$x*x$', '.inlineFormula'],
]
const code = '~~~js\nlet x=1\n~~~'
const { page, errors, quit, shot } = await launch([], path.basename(dir) + '/data')
const settle = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await settle()
}
const disk = (s) => s.replaceAll('\n', '\r\n')
let file,
  id = 0
async function open(text) {
  file = path.join(dir, ++id + '.md')
  fs.writeFileSync(file, disk(text))
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    file,
  )
  await page.waitForSelector('.paper.read')
  await settle()
}
async function verify(expected, step) {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8'), disk(expected), step)
}
async function drag(obj, x, y) {
  const a = await obj.boundingBox()
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 6 })
  await settle()
  assert(await page.locator('.dropLine').isVisible(), 'missing preview')
  await page.mouse.up()
  await settle()
  assert(!(await page.locator('.dropLine').isVisible()))
}
const rows = page.locator('.paper .mdLine:not(.afterBlock)')
async function gaps(token, css) {
  const head = '## 示例\n- 父项\n  - 子项\n    - 末项',
    tail = '1啊\n$$1$$\n- 下方\n  - 子项'
  const expected = (n) => head + '\n'.repeat(6 + n) + token + '\n'.repeat(6 - n) + tail
  await open(expected(0))
  const obj = page.locator('.paper ' + css).first()
  const initial = await rows.count(),
    final = await page.locator('.paper li').filter({ hasText: '下方' }).first().boundingBox()
  let offset = 0
  const path = [1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, 1, 1, 1]
  for (const direction of path) {
    const b = await obj.boundingBox()
    const blanks = await rows.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
    const dest =
      direction === 1
        ? blanks.find((r) => r.top >= b.y + b.height - 1)
        : blanks.findLast((r) => r.bottom <= b.y + 1)
    assert(dest, 'lost neighbouring blank ' + css + ' ' + offset)
    await drag(obj, b.x + b.width / 2, dest.y + dest.height * (direction === 1 ? 0.75 : 0.25))
    offset += direction
    await verify(expected(offset), css + ' row ' + offset)
    assert.equal(await rows.count(), initial, css + ' changed blank count at ' + offset)
    const bottom = await page.locator('.paper li').filter({ hasText: '下方' }).first().boundingBox()
    assert(
      Math.abs(bottom.y - final.y) < 1,
      css + ' moved next list ' + JSON.stringify([offset, bottom.y, final.y]),
    )
    assert.equal(await page.locator('li li li').count(), 1)
    assert(await obj.isVisible())
  }
  // Select from a manual blank to the left boundary of the moved
  // object. A trailing hidden list separator must survive if needed.
  const a = await obj.boundingBox()
  const b = await rows.nth(1).boundingBox()
  await page.mouse.move(b.x + 12, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x - 30, a.y + Math.min(a.height / 2, 8), { steps: 12 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection().toString().replaceAll('\u200b', '').trim()), '')
  await key('Backspace')
  await verify(head + '\n\n' + token + '\n'.repeat(6) + tail, css + ' delete above after drag')
  assert(await obj.isVisible())
  await key('Control+z')
  await verify(expected(0), css + ' undo after drag')
  assert(await obj.isVisible())
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await verify(expected(0), 'round trip')
  assert.equal(await rows.count(), initial)
  console.log('PASS', css, path.length, 'single row moves, stable content below, exact CRLF')
}
async function fences(token, css, head) {
  const gap = head.startsWith('-') && css !== '.formula' ? '\n' : ''
  const continued = head.startsWith('-')
  const expected = (after) =>
    [head, ...(after ? [code, token + gap] : [gap + token, code]), continued ? '2. 尾部' : '尾部'].join('\n')
  await open(expected(false))
  const obj = page.locator('.paper ' + css).first()
  for (const after of [true, false, true, false]) {
    const b = await page.locator('.codebox').boundingBox()
    await drag(obj, b.x + b.width / 2, b.y + b.height * (after ? 0.75 : 0.25))
    await verify(expected(after), css + ' code boundary')
    assert.equal(await page.locator(css + ':visible').count(), 1)
    assert.equal(await page.locator('.codebox').count(), 1)
    assert.equal(await page.locator('li ' + css).count(), 0, 'full-width drop must not join the last child')
    if (continued) assert.equal(await page.locator('ol[start="2"] li').innerText(), '尾部')
    assert.equal(await rows.count(), 0)
  }
  console.log('PASS', css, 'both fence boundaries')
}
async function terminal(token, css) {
  const obj = page.locator('.paper ' + css).first()
  for (const n of [1, 4]) {
    const blanks = '\n'.repeat(n)
    const head = '- 父\n  - 子\n' + (css === '.formula' ? '' : '\n')
    await open(head + token + blanks)
    for (const below of [true, false, true, false]) {
      const b = await rows.nth(below ? -1 : 0).boundingBox()
      await drag(obj, b.x + 40, b.y + b.height * (below ? 0.8 : 0.2))
      await verify(head + (below ? blanks + token : token + blanks), css + ' EOF ' + n)
      assert.equal(await rows.count(), n)
      assert.equal(await page.locator('li ' + css).count(), 0)
    }
  }
  console.log('PASS', css, 'terminal blank, first and last row, list separator')
}
async function between(token, css) {
  const head = '- 父\n  - 甲',
    tail = '乙\n\n\n\n尾'
  const original = head + token + tail
  const obj = page.locator('.paper ' + css).first()
  await open(original)
  for (let k = 0; k < 4; k++) {
    const blank = await rows.first().boundingBox()
    await drag(obj, blank.x + 15, blank.y + blank.height / 2)
    await verify(head + '乙\n\n' + token + '\n\n\n尾', css + ' leave text')
    const [x, y] = await page.locator('li li').evaluate((el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      while (w.nextNode()) {
        const i = w.currentNode.data.indexOf('甲乙')
        if (i < 0) continue
        const r = document.createRange()
        r.setStart(w.currentNode, i + 1)
        r.collapse(true)
        const b = r.getBoundingClientRect()
        return [b.x + 0.25, b.top + b.height / 2]
      }
      throw Error('missing text')
    })
    await drag(obj, x, y)
    await verify(original, css + ' back between characters')
    assert.equal(await page.locator('li li ' + css).count(), 1)
  }
  console.log('PASS', css, 'four round trips from nested text to a blank row and back')
}
async function edges(token, css) {
  const text = (n, m) => '## 顶部\n前文' + '\n'.repeat(n) + token + '\n'.repeat(m) + '末尾'
  await open(text(6, 6))
  await key('Control+e')
  const obj = page.locator('.paper ' + css).first()
  if (css === '.diagram') await page.waitForSelector('.diagram svg')
  for (const below of [false, true]) {
    const a = await obj.boundingBox(),
      b = await rows.nth(below ? -2 : 1).boundingBox()
    await page.mouse.move(b.x + 10, b.y + b.height / 2)
    await page.mouse.down()
    const dy = Math.min(8, a.height / 2)
    await page.mouse.move(a.x + (below ? a.width + 30 : -30), a.y + (below ? a.height - dy : dy), {
      steps: 12,
    })
    await page.mouse.up()
    await settle()
    const selected = await page.evaluate(() => getSelection().toString().replaceAll('\u200b', '').trim())
    assert.equal(selected, '', 'fixture must only select blank lines ' + css)
    await key(below ? 'Delete' : 'Backspace')
    await verify(below ? text(6, 2) : text(2, 6), css + ' edge ' + below)
    assert(await obj.isVisible(), css + ' disappeared after removing blanks')
    await key('Control+z')
    await verify(text(6, 6), 'undo blank deletion')
    assert(await obj.isVisible(), css + ' switched to source on undo')
    const restored = await rows.nth(below ? -2 : 1).boundingBox()
    assert(Math.abs(restored.y - b.y) < 1, css + ' changed layout after undo ' + [restored.y, b.y])
  }
  // Positive control. A selection that spans the entire object must delete it.
  const left = await rows.nth(1).boundingBox(),
    right = await rows.nth(-2).boundingBox()
  await page.mouse.move(left.x + 10, left.y + 10)
  await page.mouse.down()
  await settle()
  await page.mouse.move(right.x + 10, right.y + 10, { steps: 10 })
  await page.mouse.up()
  const positions = await page.evaluate(() => {
    const r = getSelection().getRangeAt(0)
    return [r.startContainer, r.endContainer].map((n) => {
      const el = n.nodeType === 3 ? n.parentElement : n
      return Number(el.closest('section').dataset.from) + Number(el.closest('[data-run]').dataset.run)
    })
  })
  assert.deepEqual(
    positions,
    ['## 顶部\n前文\n\n'.length, text(6, 6).length - '\n\n末尾'.length],
    css + ' selection endpoints',
  )
  await key('Backspace')
  await verify('## 顶部\n前文\n\n\n\n末尾', css + ' full selection')
  await key('Control+z')
  await verify(text(6, 6), 'undo object deletion')
  console.log('PASS', css, 'blank selections above/below, explicit selection and undo')
}
try {
  await page.setViewportSize({ width: 1380, height: 930 })
  for (const [token, css] of [
    ...objects,
    [code, '.codebox'],
    ['| 甲 | 乙 |\n| --- | --- |\n| X | Y |', 'table'],
    ['~~~mermaid\ngraph TD\nA-->B\n~~~', '.diagram'],
    ['---', 'hr'],
  ])
    await edges(token, css)
  for (const [token, css] of objects) {
    await gaps(token, css)
    await fences(token, css, '开头')
    await fences(token, css, '- 父\n  - 子')
    await terminal(token, css)
    if (css !== '.formula') await between(token, css)
  }
  assert.deepEqual(errors, [])
} catch (e) {
  console.error('file', id, JSON.stringify(fs.readFileSync(file, 'utf8')))
  await shot('media-rows-failure')
  throw e
} finally {
  await quit()
}
