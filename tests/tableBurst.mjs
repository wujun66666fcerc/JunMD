import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'

const row = 86
const rows = Array.from(
  { length: 180 },
  (_, i) => '| 日程' + i + ' | 资料' + i + ' | 待定' + i + ' | 说明' + i + ' |',
)
rows[row + 1] = '| 下一行 | $a_1=b$ | [例子](https://example.org) | **加粗** |'
const original =
  '下周安排\n\n| 日程 | 资料 | 状态 | 说明 |\n| --- | --- | --- | --- |\n' + rows.join('\n') + '\n\n下文'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
const { page, live, key, frame, save, quit, errors, delay } = await openTable('连续填写', bytes(original))
const target = page.locator('.pane.active .paper tbody tr').nth(row).locator('td').nth(1)
const peer = page.locator('.pane:not(.active) .paper.read tbody tr').nth(row + 1)
const check = async (text) => {
  const actual = await save()
  assert(actual.equals(bytes(text)), actual.toString().split('\n')[row + 4])
  const starts = await peer.evaluate((tr) => {
    const base = Number(tr.closest('section').dataset.from)
    const math = Number(tr.querySelector('[data-math-at]')?.dataset.mathAt)
    const range = (cell) => {
      const [start, n] = cell.dataset.origin.split(',').map(Number)
      return [base + start, n]
    }
    return [+tr.cells[0].dataset.start, base + math, range(tr.cells[2]), range(tr.cells[3])]
  })
  assert.deepEqual(starts, [
    text.indexOf('下一行'),
    text.indexOf('$a_1=b$'),
    [text.indexOf('例子'), 2],
    [text.indexOf('加粗'), 2],
  ])
}
try {
  await page.setViewportSize({ width: 1700, height: 748 })
  await page.locator('.paper.read td').first().waitFor()
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await page.locator('.paneTab').first().click()
  await peer.waitFor()
  await target.evaluate((td) => td.scrollIntoView({ block: 'center' }))
  await target.dblclick()
  await live.waitFor()
  await target.evaluate((td) => {
    const n = td.querySelector('[data-run]').firstChild
    getSelection().collapse(n, n.length)
    const other = document.querySelector('.pane:not(.active) .paper.read table')
    window.kept = () => td.isConnected && other.isConnected
  })
  await frame()
  // A complete insert/erase before the next parse must not leave stale DOM.
  await page.keyboard.insertText('退')
  await page.keyboard.press('Backspace')
  await delay(150)
  assert.equal((await target.innerText()).trim(), '资料86')
  assert(await target.evaluate((td) => td.contains(getSelection().focusNode)))
  await page.keyboard.type('Work', { delay: 15 })
  await delay(220)
  assert(await page.evaluate(() => window.kept()))
  const changed = original.replace('资料86', '资料86Work')
  await check(changed)
  await key('Control+z')
  await check(original)
  await key('Control+y')
  await check(changed)
  await key('Tab')
  await page.keyboard.type('123', { delay: 15 })
  await check(changed.replace('待定86', '123待定86'))
  await key('Control+z')
  await check(changed)
  await key('Control+z')
  await check(original)
  assert.deepEqual(errors, [])
  console.log('PASS both views, formatted source positions, undo groups per cell and redo')
} finally {
  await quit()
}
