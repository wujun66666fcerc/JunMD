import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'quotes-'))
const file = path.join(dir, '带列表的引用.md')
const source = '> 讲解 **示例** 的步骤\n>\n> 1. 先读\n>\n> 2. 后写\n>\n> 补充\n\n结束'
const bytes = (text) => '\ufeff' + text.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(source))
const { page, quit, shot, errors } = await launch([file], path.relative(root, path.join(dir, 'data')))
const key = (k) => page.keyboard.press(k)
const quote = page.locator('.paper blockquote')
const layout = () =>
  quote.evaluate((el) => ({
    height: el.offsetHeight,
    line: parseFloat(getComputedStyle(el).lineHeight),
    blanks: el.querySelectorAll('[data-blank]').length,
    items: el.querySelectorAll('li').length,
    caret: !!getSelection().focusNode?.parentElement?.closest('blockquote [data-blank]'),
  }))
async function check(text) {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(text))
  assert.equal(await quote.count(), 1)
}
try {
  await page.locator('.paper.read blockquote').waitFor()
  const initial = await layout()
  await quote.locator('p').first().dblclick()
  await page.locator('.live').waitFor()
  await key('End')
  const start = performance.now()
  for (let i = 1; i <= 3; i++) {
    await key('Enter')
    const current = await layout()
    console.log('quoted row', i, initial, current)
    assert(current.caret)
    assert.equal(current.blanks, initial.blanks + i)
    assert.equal(current.items, 2)
    assert(Math.abs(current.height - initial.height - i * initial.line) < 1)
  }
  console.log('three Returns including layout checks, ms', Math.round(performance.now() - start))
  await shot('quoted-enter')
  const more = (n) => source.replace('步骤', '步骤' + '\n> '.repeat(n))
  await check(more(3))
  await key('Backspace')
  await check(more(2))
  await key('Delete')
  await check(more(2).replace('\n>\n', '\n'))
  await key('Control+z')
  await check(more(2))
  await key('Control+e')
  await page.locator('.paper.read').waitFor()
  // One bare separator is required to leave the list before 补充.
  assert.equal((await layout()).blanks, 4)
  await quote.locator('[data-blank]').first().dblclick()
  await page.locator('.live').waitFor()
  await page.keyboard.insertText('新增')
  await check(source.replace('步骤', '步骤\n> 新增\n> '))
  await quote.locator('li p').first().click()
  await key('End')
  await key('Enter')
  await key('Backspace')
  assert((await layout()).caret)
  await key('Backspace')
  await check(source.replace('步骤', '步骤\n> 新增\n> '))
  await key('Shift+Enter')
  assert((await layout()).caret)
  await key('Backspace')
  await check(source.replace('步骤', '步骤\n> 新增\n> '))
  await shot('quoted-list')
  assert.deepEqual(errors, [])
  console.log('PASS quoted blanks, list exit, continuation, undo and exact BOM/CRLF')
} finally {
  await quit()
}
