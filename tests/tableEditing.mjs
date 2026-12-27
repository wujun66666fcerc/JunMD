import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const index = 124
const rows = Array.from(
  { length: 260 },
  (_, i) => '| 记录' + i + ' | 待看' + i + ' | 资料' + i + ' | 人员' + i + ' |',
)
rows[index - 1] = '| 预留 |  | 复核 | 备注 |'
rows[index + 2] = '| 需要 | **强调** | [链接](https://example.org/资料) | 甲\\|乙 |'
const original =
  '上文\n\n| 主题 | 进度 | 参考 | 联系人 |\n| :--- | --- | --- | ---: |\n' + rows.join('\n') + '\n\n后文。'
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
const { page, live, key, frame, save, quit, errors, delay, shot } = await openTable('待核对', bytes(original))
const cell = (r, c) => live.locator('tbody tr').nth(r).locator('td').nth(c)
const input = (s) => page.keyboard.insertText(s)
const start = async (r = index, c = 1) => {
  await cell(r, c).evaluate((td) => {
    td.scrollIntoView({ block: 'center' })
    const n = td.querySelector('[data-run]').firstChild
    getSelection().collapse(n, n.data.length)
  })
  await frame()
}
const check = async (expect) => {
  const disk = await save()
  assert(
    disk.equals(bytes(expect)),
    disk
      .toString()
      .split('\n')
      .slice(index + 4, index + 8)
      .join('\n'),
  )
}
const undo = async (n) => {
  while (n--) await key('Control+z')
  await check(original)
}
try {
  await page.setViewportSize({ width: 1120, height: 718 })
  await page.locator('.paper.read td').first().dblclick()
  await live.waitFor()
  const cdp = await page.context().newCDPSession(page)
  const left = '待看' + index
  const right = '资料' + index
  const note = '甲乙'
  await start()
  await input(note)
  await page.keyboard.press('Tab')
  await input('读')
  await check(original.replace(left, left + note).replace(right, '读' + right))
  await undo(2)
  console.log('PASS immediate Tab, next cell, undo')
  await start(index - 1, 1)
  await input('试')
  await page.keyboard.press('Backspace')
  await delay(180)
  assert.equal((await cell(index - 1, 1).innerText()).replaceAll('\u200b', '').trim(), '')
  await input('核')
  await page.keyboard.press('Tab')
  await input('补')
  await check(original.replace('预留 |  | 复核', '预留 | 核 | 补复核'))
  await undo(2)
  console.log('PASS blank cell, erase to original, retype before Tab')
  await start()
  const point = await cell(index + 1, 1).boundingBox()
  await input(' ')
  await page.mouse.click(point.x + 24, point.y + 18)
  await frame()
  assert(await cell(index + 1, 1).evaluate((td) => td.contains(getSelection()?.focusNode)))
  await check(original.replace(left, left + ' '))
  await undo(1)
  console.log('PASS immediate click after a space')
  await start()
  const target = cell(index + 1, 1)
  const box = await target.boundingBox()
  await input(note)
  await page.mouse.click(box.x + 25, box.y + 18)
  assert(await target.evaluate((td) => td.contains(getSelection()?.focusNode)))
  await key('Control+a')
  await input('新')
  await check(original.replace(left, left + note).replace('待看' + (index + 1), '新'))
  await undo(2)
  console.log('PASS immediate next-row click and replace')
  await start()
  await input('甲')
  await cdp.send('Input.imeSetComposition', { text: 'riqi', selectionStart: 4, selectionEnd: 4 })
  await cdp.send('Input.insertText', { text: '日期' })
  await check(original.replace(left, left + '甲日期'))
  await undo(2)
  await start()
  await input('甲')
  await cdp.send('Input.imeSetComposition', { text: 'riqi', selectionStart: 4, selectionEnd: 4 })
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await check(original.replace(left, left + '甲'))
  await undo(1)
  console.log('PASS commit and cancel composition, save now, undo')
  for (const convert of ['日期', '', '甲|乙']) {
    await start()
    await cell(index, 1).evaluate((td) => {
      const n = td.querySelector('[data-run]').firstChild
      getSelection().setBaseAndExtent(n, n.length, n, 0)
    })
    await frame()
    await cdp.send('Input.imeSetComposition', { text: 'riqi', selectionStart: 4, selectionEnd: 4 })
    if (convert) {
      await cdp.send('Input.insertText', { text: convert })
      await check(original.replace(left, convert.replace('|', '\\|')))
      await key('Control+z')
    } else {
      await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      await frame()
    }
    const selection = await cell(index, 1).evaluate((td) => {
      const s = getSelection()
      return [s.toString(), s.anchorOffset, s.focusOffset, td.contains(s.focusNode)]
    })
    assert.deepEqual(selection, [left, left.length, 0, true], convert)
    await check(original)
  }
  console.log('PASS restore backward selection on IME cancellation and undo, including escaped pipe')
  await start()
  await input('添')
  await delay(240)
  const src = original.replace(left, left + '添')
  const at = src.indexOf('甲\\|乙')
  assert.deepEqual(
    await cell(index + 2, 3).evaluate((td) => [+td.dataset.start, +td.dataset.end, +td.dataset.limit]),
    [at, at + 4, at + 5],
  )
  await cell(index + 2, 3).click()
  await key('Home')
  await key('ArrowRight')
  await key('Delete')
  await check(src.replace('甲\\|乙', '甲乙'))
  await undo(2)
  console.log('PASS offset rebase, formatted and escaped cells below')
  await start()
  await input('添')
  await page.keyboard.press('Control+Enter')
  const extra = '|  |  |  |  |'
  await check(src.replace(rows[index + 1], extra + '\n' + rows[index + 1]))
  await undo(2)
  console.log('PASS insert a row before pending rendering')
  await start()
  await input('添')
  await page.keyboard.press('Control+End')
  await input('最后')
  await check(src + '最后')
  await undo(2)
  console.log('PASS jump outside the table before pending rendering')
  await start()
  const long = 'a'.repeat(65)
  await input(long)
  await delay(250)
  const info = async () =>
    cell(index, 1).evaluate((td) => {
      const wide = td.closest('.wide')
      const box = td.getBoundingClientRect()
      const r = getSelection().getRangeAt(0).getBoundingClientRect()
      const rect = wide.getBoundingClientRect()
      return {
        ok: td.scrollWidth <= td.clientWidth + 1 && r.left <= box.right + 1 && r.left >= box.left - 1,
        inView: r.right <= rect.right + 1 && r.left >= rect.left - 1,
      }
    })
  for (const width of [1120, 1440, 900, 1120]) {
    await page.setViewportSize({ width, height: 718 })
    await frame()
    await frame()
    const metric = await info()
    assert(metric.ok && metric.inView, 'long word after resize to ' + width)
  }
  if (process.argv.includes('--shots')) await shot('table-after-resize')
  await check(original.replace(left, left + long))
  await undo(1)
  assert.deepEqual(errors, [])
  console.log('PASS long word stays inside the cell across resizes')
} finally {
  await quit()
}
