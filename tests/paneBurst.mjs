import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'pane-burst-'))
const file = path.join(dir, '三栏校样.md')
const first = '待校对的正文。'
const next = '另一段的落点在此。'
const tail = '长篇分栏记录。'.repeat(45)
const original = first + '\n\n' + next + '\n\n' + tail
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(original))
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/work')
const key = (k) => page.keyboard.press(k)
const panes = page.locator('.pane')
const [a, b, c] = [0, 1, 2].map((i) => panes.nth(i))
const tab = (p) => p.locator('.paneTab').click()
const split = (name) => page.getByRole('button', { name, exact: true }).first().click()
const para = (p, i) => p.locator('.paper p').nth(i)
async function at(p, index, offset) {
  return para(p, index).evaluate((el, pos) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const n = w.nextNode()
    const range = new Range()
    range.setStart(n, pos)
    range.collapse(true)
    const box = range.getBoundingClientRect()
    return { x: box.x + 1, y: box.y + box.height / 2 }
  }, offset)
}
async function repeated(p, s) {
  const expected = first + s
  const visible = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.pane .paper'), (e) => e.querySelector('p').textContent),
  )
  assert.deepEqual(visible, [expected, expected, expected])
  assert(await p.locator('.live').evaluate((el) => el === document.activeElement))
}
const save = async (text) => {
  await key('Control+s')
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
  assert(fs.readFileSync(file).equals(bytes(text)), 'three pane saved text')
}
try {
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 1600, height: 1070 })
  await page.waitForSelector('.paper.read p')
  await split('左右分栏')
  await b.locator('.paneTab').waitFor()
  await split('上下分栏')
  await c.locator('.paneTab').waitFor()
  await tab(a)
  await key('Control+e')
  await para(a, 0).click()
  await key('End')
  const point = await at(b, 1, 3)
  // No delay before entering the second view. Pointerdown must commit the
  // pending offset changes before hit testing the following paragraph.
  for (const word of ['甲', '乙', '丙']) await page.keyboard.insertText(word)
  await page.mouse.dblclick(point.x, point.y)
  await b.locator('.live').waitFor()
  await page.keyboard.insertText('补')
  const updated = first + '甲乙丙\n\n' + next.slice(0, 3) + '补' + next.slice(3) + '\n\n' + tail
  await save(updated)
  await key('Control+z')
  await save(original.replace(first, first + '甲乙丙'))
  await key('Control+z')
  await save(original)
  await key('Control+y')
  await save(original.replace(first, first + '甲乙丙'))
  await key('Control+y')
  await save(updated)
  if (process.argv.includes('--shots')) await shot('pane-fast-transfer')
  console.log('PASS immediate double click in a following paragraph, two live panes, undo and redo')
  await key('Control+e')
  await tab(a)
  await para(a, 0).click()
  await key('End')
  await page.keyboard.insertText('丁')
  await repeated(a, '甲乙丙丁')
  await key('Control+Home')
  await key('Control+Shift+End')
  await page.keyboard.insertText('**只看这里**')
  await save('**只看这里**')
  for (const p of [b, c]) assert.equal(await p.locator('.paper strong').first().textContent(), '只看这里')
  await key('Control+z')
  await save(updated.replace('甲乙丙', '甲乙丙丁'))
  await key('Control+z')
  await save(updated)
  assert.deepEqual(errors, [])
  console.log('PASS direct preview in two readers, structured replacement and exact bytes')
} finally {
  await quit()
}
