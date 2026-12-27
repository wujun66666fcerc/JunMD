import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'pane-media-'))
const file = path.join(dir, '插图和公式.md')
const pic = '![图|100](a.png)',
  eq = '$a+b$',
  focus = '要核对的句子'
const original =
  '\ufeff# 开头\r\n\r\n甲方乙方' + eq + '后\n\n' + focus + '\r\n\n戊方己方\r\n\r\n' + pic + '\n\n末尾'
const plain = (text) => text.slice(1).replaceAll('\r\n', '\n')
fs.writeFileSync(file, original)
fs.writeFileSync(path.join(dir, 'a.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const { page, quit, errors } = await launch([file], path.basename(dir) + '/data')
const [left, right] = [0, 1].map((i) => page.locator('.pane').nth(i))
const writer = left.locator('.writer'),
  key = (k) => page.keyboard.press(k)
const frames = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const check = async (expected, word = focus) => {
  await key('Control+s')
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
  const current = fs.readFileSync(file, 'utf8')
  const selection = await writer.evaluate((e) => [
    e.selectionStart,
    e.selectionEnd,
    e.selectionDirection,
    e.value.slice(e.selectionStart, e.selectionEnd),
  ])
  const at = plain(expected).indexOf(word)
  assert.equal(current, expected)
  assert.deepEqual(selection, [at, at + word.length, 'backward', word])
}
const select = async (word) => {
  await left.locator('.paneTab').click()
  await writer.focus()
  await writer.evaluate((e, word) => {
    const i = e.value.indexOf(word)
    e.setSelectionRange(i, i + word.length, 'backward')
  }, word)
  await frames()
  await right.locator('.paneTab').click()
}
const drag = async (selector, word) => {
  const [x, y] = await right.locator('.paper').evaluate((paper, word) => {
    const w = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) {
      const n = w.currentNode,
        at = n.data.indexOf(word)
      if (at === -1) continue
      const r = document.createRange()
      r.setStart(n, at + 2)
      r.collapse(true)
      const b = r.getBoundingClientRect()
      return [b.left + 0.25, b.top + b.height / 2]
    }
    throw Error(word)
  }, word)
  const b = await right.locator(selector).boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  try {
    await page.mouse.move(x, y, { steps: 6 })
    await frames()
    assert.equal(
      Number(await right.locator('.dropLine').getAttribute('data-at')),
      plain(original).indexOf(word) + 2,
    )
  } finally {
    await page.mouse.up()
  }
}
try {
  page.setDefaultTimeout(4000)
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.waitForSelector('.paper.read .photo img')
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await left.locator('.paneTab').click()
  await key('Control+/')
  await writer.waitFor()
  await select(focus)
  await key('Control+e')
  await right.locator('.live .photo img').waitFor()
  await frames()
  await check(original)
  for (const [sel, word, after, token] of [
    ['.photo', '甲方乙方', original.replace(pic + '\n', '').replace('甲方', '甲方' + pic), pic],
    ['.inlineFormula', '戊方己方', original.replace(eq, '').replace('戊方', '戊方' + eq), eq],
  ]) {
    await select(focus)
    await drag(sel, word)
    await check(after)
    await key('Control+z')
    await check(original)
    await key('Control+y')
    await check(after)
    await key('Control+z')
    await check(original)
    await select(token)
    await drag(sel, word)
    await check(after, token)
    await key('Control+z')
    await check(original, token)
  }
  assert.deepEqual(errors, [])
  console.log('PASS selections inside and across a move, mixed line endings, undo and redo')
} finally {
  await quit()
}
