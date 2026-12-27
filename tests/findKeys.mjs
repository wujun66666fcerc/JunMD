import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'find-keys-'))
const file = path.join(dir, '任务.md')
const original = '任务[3] 和 任务[3]\n\n下一段'
fs.writeFileSync(file, original)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/profile')
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const query = page.locator('.find input').first()
const sub = page.locator('.find input').last()
const count = page.locator('.find small')
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const focused = (locator) => locator.evaluate((el) => document.activeElement === el)
async function checkSelection(value) {
  await count.getByText('2/2').waitFor()
  assert.equal(await query.inputValue(), value)
  assert(await focused(query))
  assert.deepEqual(await query.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, value.length])
}
try {
  await page.waitForSelector('.paper.read p')
  const select = (p) =>
    p.evaluate((el) => {
      const node = el.firstChild
      window.getSelection().setBaseAndExtent(node, 8, node, 13)
    })
  await select(page.locator('.read p').first())
  await key('Control+f')
  assert.equal(await query.inputValue(), '任务[3]')
  await checkSelection('任务[3]')
  await key('Control+h')
  await checkSelection('任务[3]')
  await key('Tab')
  assert(await focused(sub))
  await key('Shift+Tab')
  assert(await focused(query))
  await key('Tab')
  await sub.fill('已办')
  await sub.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  )
  assert(await page.locator('.paper.read').isVisible())
  await key('Enter')
  await count.getByText('1/1').waitFor()
  assert(await focused(sub))
  await shot('replace-one')
  await key('Enter')
  await count.getByText('0/0').waitFor()
  assert(await focused(sub))
  await key('Escape')
  await key('Control+/')
  await writer.waitFor()
  assert.equal(await writer.inputValue(), '已办 和 已办\n\n下一段')
  await key('Control+z')
  assert.equal(await writer.inputValue(), '任务[3] 和 已办\n\n下一段')
  await key('Control+z')
  assert.equal(await writer.inputValue(), original)
  await writer.evaluate((el) => el.setSelectionRange(8, 13, 'backward'))
  await key('Control+h')
  await checkSelection('任务[3]')
  await button('区分大小写').click()
  assert.equal(await count.innerText(), '2/2', 'keep the selected occurrence when changing case sensitivity')
  await button('正则表达式').click()
  assert.equal(await query.inputValue(), '任务\\[3\\]')
  await count.getByText('2/2').waitFor()
  await button('正则表达式').click()
  assert.equal(await query.inputValue(), '任务[3]')
  assert.equal(await count.innerText(), '2/2')
  await query.fill('任务')
  await key('Enter')
  await button('区分大小写').click()
  assert.equal(await count.innerText(), '2/2')
  await button('正则表达式').click()
  await count.getByText('2/2').waitFor()
  await query.fill('任.*?\\]')
  await count.getByText('1/2').waitFor()
  await button('正则表达式').click()
  assert.equal(await query.inputValue(), '任.*?\\]', 'leave an explicitly typed pattern alone')
  await button('正则表达式').click()
  await key('Escape')
  await writer.evaluate((el) => el.setSelectionRange(8, 13))
  await key('Control+f')
  await checkSelection('任务\\[3\\]')
  await key('Escape')
  await writer.evaluate((el) => el.setSelectionRange(0, el.value.length))
  await key('Control+f')
  assert.equal(await query.inputValue(), '任务\\[3\\]', 'do not join lines into a different query')
  await key('Escape')
  await key('Control+s')
  await key('Control+/')
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  const run = page.locator('.live :is(p[data-run], p [data-run])').first()
  await select(run)
  await key('Control+f')
  await checkSelection('任务\\[3\\]')
  await query.fill('下一段')
  await select(run)
  await key('Control+h')
  await checkSelection('任务\\[3\\]')
  await key('Escape')
  assert.deepEqual(errors, [])
  console.log('PASS find selected occurrence, literal regex seed, Tab, Enter, IME, repeat replace and undo')
} finally {
  await quit()
}
