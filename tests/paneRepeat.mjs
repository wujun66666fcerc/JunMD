import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'panes-repeat-'))
const file = path.join(dir, '相同文字.md')
const base = '甲'.repeat(12) + '🌼乙'
fs.writeFileSync(file, base)
const { page, quit, errors } = await launch([file], path.basename(dir) + '/work')
const key = (k) => page.keyboard.press(k)
const frames = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const [left, right] = [0, 1].map((i) => page.locator('.pane').nth(i))
const writer = left.locator('.writer'),
  other = right.locator('.writer')
const check = async (label, at, end) => {
  await frames()
  const value = await writer.evaluate((e) => [e.selectionStart, e.selectionEnd, e.selectionDirection])
  assert.deepEqual(value, [at, end, 'backward'], label)
}
try {
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await left.locator('.paneTab').click()
  await key('Control+/')
  await writer.focus()
  await writer.evaluate((el) => el.setSelectionRange(5, 8, 'backward'))
  await right.locator('.paneTab').click()
  await key('Control+/')
  await other.focus()
  await key('Control+Home')
  await check('blurred', 5, 8)
  for (const [keys, delta] of [
    [['甲'], 1],
    [['甲', '甲', '甲'], 3],
    [['Delete', 'Delete', 'Delete'], -3],
    [['Backspace', 'Backspace'], -2],
  ]) {
    await key('Control+Home')
    if (keys[0] === 'Backspace') for (let i = 0; i < 3; i++) await key('ArrowRight')
    for (const k of keys)
      if (k === '甲') await page.keyboard.insertText(k)
      else await key(k)
    await check(keys.join(''), 5 + delta, 8 + delta)
    await key('Control+z')
    await check('undo', 5, 8)
    await key('Control+y')
    await check('redo', 5 + delta, 8 + delta)
    await key('Control+z')
    await check('undo', 5, 8)
  }
  // Replacing through the selection in another view must not silently select
  // the replacement for deletion, or leave either endpoint inside a surrogate.
  await other.evaluate((e) => e.setSelectionRange(4, 10))
  await page.keyboard.insertText('🧪一次新修订')
  await frames()
  const fresh = await writer.inputValue()
  const position = await writer.evaluate((e) => [e.selectionStart, e.selectionEnd])
  const after = fresh.indexOf('新修订') + '新修订'.length
  assert.deepEqual(position, [after, after])
  assert(fresh.slice(0, position[0]).isWellFormed())
  assert(fresh.slice(position[0]).isWellFormed())
  await left.locator('.paneTab').click()
  await key('Control+f')
  await left.locator('.find input').first().waitFor()
  await key('Escape')
  await page.keyboard.insertText('校')
  await key('Control+s')
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
  assert.equal(fs.readFileSync(file, 'utf8'), fresh.slice(0, after) + '校' + fresh.slice(after))
  assert.deepEqual(errors, [])
  console.log('PASS repeated text, grouped typing and removal, overlapping edits protect new emoji')
} finally {
  await quit()
}
