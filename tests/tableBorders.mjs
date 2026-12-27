import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const source = '上文\r\n\r\n名字|地点|备注\n:---|---|---:\r\n甲|一|原\n乙|二|留\r\n丙\n\n下文\r\n'
const bytes = (s) => Buffer.from('\ufeff' + s)
const { page, quit, errors, frame, key, live, save, paste } = await openTable('紧凑表格', bytes(source))
const read = () =>
  live
    .locator('tr')
    .evaluateAll((rs) =>
      rs.map((r) => [...r.cells].map((td) => td.innerText.trim().replaceAll('\u200b', ''))),
    )
const caret = () =>
  live.evaluate((el) => {
    const s = getSelection()
    const td = s.focusNode?.parentElement?.closest('td,th')
    return [td?.parentElement.rowIndex, td?.cellIndex]
  })
const misses = []
try {
  await page.locator('.paper.read td').first().dblclick()
  await live.waitFor()
  const grid = await read()
  for (const [r, c, action, value, result] of [
    [0, 0, 'Backspace', '', '| |地点|备注'],
    [0, 2, 'Delete', '', '名字|地点| |'],
    [1, 0, 'Backspace', '', '| |一|原'],
    [1, 2, 'Delete', '', '甲|一| |'],
    [1, 1, 'Delete', '', '甲||原'],
    [3, 0, 'Delete', '', '|  |'],
    [2, 1, 'insert', 'C:\\', '乙|C:\\ |留'],
    [2, 0, 'insert', '# 新页', '| # 新页|二|留'],
    [2, 0, 'insert', '> 引用', '| > 引用|二|留'],
    [2, 0, 'insert', '1. 列表', '| 1. 列表|二|留'],
    [2, 0, 'insert', '    注', '|     注|二|留'],
    [2, 0, 'tsv', 'C:\\\tD:\\', 'C:\\ |D:\\ |留'],
  ]) {
    const target = live.locator('tr').nth(r).locator('td,th').nth(c)
    await target.click()
    await key('Control+a')
    assert.equal(await page.evaluate(() => getSelection().toString()), grid[r][c])
    if (action === 'insert') await page.keyboard.insertText(value)
    else if (action === 'tsv') await paste(value)
    else await key(action)
    await frame()
    const snapshot = await save()
    const found = await read()
    const pos = await caret()
    const want = structuredClone(grid)
    value.split('\t').forEach((v, i) => (want[r][c + i] = v.trim()))
    const bad = JSON.stringify(found) !== JSON.stringify(want) || pos.join() !== [r, c].join()
    assert(
      snapshot.equals(bytes(source.replace(['名字|地点|备注', '甲|一|原', '乙|二|留', '丙'][r], result))),
      result,
    )
    if (bad) misses.push([r, c, action, value])
    if (!snapshot.equals(bytes(source))) {
      await key('Control+z')
      assert((await save()).equals(bytes(source)))
    }
  }
  for (const [r, c, chars] of [
    [1, 0, '1. abc'],
    [2, 1, 'Z:\\temp\\'],
    [3, 0, '- next'],
    [2, 2, 'new job'],
  ]) {
    await live.locator('tr').nth(r).locator('td').nth(c).click()
    await key('Control+a')
    let partial = ''
    for (const k of chars) {
      await key(k === ' ' ? 'Space' : k)
      partial += k
      const actual = await read()
      assert.deepEqual(await caret(), [r, c], partial)
      assert.equal(actual[r][c], partial.trim(), partial)
      assert.equal(actual[r][c + 1], grid[r][c + 1])
    }
    for (let i = 0; i < chars.length; i++) await key('Control+z')
    assert((await save()).equals(bytes(source)), chars)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(misses, [])
  console.log(
    'PASS edge and header cells, paths, block markers, spaced text and undo with mixed line endings',
  )
} finally {
  await quit()
}
