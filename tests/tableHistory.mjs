import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const src =
  '# 每周任务\r\n\r\n任务  |  状态  |时间\n:---| :---: | ---:\r\n原项目|  未完成  |今晚\n核对这里 | 等待 |下周\r\n复查 | 归档 | 月末\n\n最后一段\r\n'
const expected = src.replace('未完成', '全部完成').replace('今晚', '明天上午')
const bytes = (text) => Buffer.from('\ufeff' + text)
const { page, quit, errors, frame, key, live, save, paste } = await openTable('清单', bytes(src))
const [left, right] = [0, 1].map((i) => page.locator('.pane').nth(i))
const writer = left.locator('.writer')
const focus = '核对这里'
const at = (text) => text.replaceAll('\r\n', '\n').indexOf(focus)
const check = async (name, expected) => {
  const actual = await save()
  const range = await writer.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection])
  const selection = await live.evaluate((el) => {
    const s = getSelection()
    const td = s.focusNode?.parentElement?.closest('td,th')
    return [
      document.activeElement === el,
      s.toString(),
      s.anchorOffset > s.focusOffset,
      td?.cellIndex,
      td?.parentElement.rowIndex,
    ]
  })
  assert(actual.equals(bytes(expected)), name)
  return { range, selection }
}
try {
  await page.setViewportSize({ width: 1400, height: 850 })
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await left.locator('.paneTab').click()
  await key('Control+/')
  await writer.focus()
  await writer.evaluate(
    (el, [start, end]) => el.setSelectionRange(start, end, 'backward'),
    [at(src), at(src) + focus.length],
  )
  await frame()
  await right.locator('.paneTab').click()
  await right.locator('.paper.read td').nth(1).dblclick()
  await live.waitFor()
  await live
    .locator('td')
    .nth(1)
    .evaluate((td) => {
      const n = td.querySelector('[data-run]').firstChild
      getSelection().setBaseAndExtent(n, 3, n, 0)
    })
  await frame()
  const start = await check('before', src)
  await paste('全部完成\t明天上午\r\n')
  const edit = await check('paste', expected)
  await key('Control+z')
  const restored = await check('undo', src)
  await key('Control+y')
  const redo = await check('redo', expected)
  await key('Control+z')
  const second = await check('again', src)
  assert.deepEqual(errors, [])
  assert.deepEqual(start.selection, [true, '未完成', true, 1, 1])
  assert.deepEqual(restored, start)
  assert.deepEqual(second, start)
  assert.deepEqual(edit.range, [at(expected), at(expected) + focus.length, 'backward'])
  assert.deepEqual(redo, edit)
  console.log('PASS reverse source and live selections, redo and exact mixed bytes')
} finally {
  await quit()
}
