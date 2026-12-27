import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const source =
  '开头\r\n\r\n日子|  早上 |晚上\n:----|---|----:\r\n今天 | 阅读 | 写字\n明天 | 走路 | 做饭\r\n后天 | 出门 | 休息\n\n结尾\r\n'
const bytes = (text) => Buffer.from('\ufeff' + text)
const { page, quit, errors, frame, key, live, save } = await openTable('班次', bytes(source))
const command = (name) => page.getByRole('button', { name, exact: true }).first()
const selection = () =>
  live.evaluate((root) => {
    const s = getSelection()
    const td = s.focusNode?.parentElement?.closest('td,th')
    return [document.activeElement === root, td?.parentElement.rowIndex, td?.cellIndex]
  })
try {
  await page.locator('.paper.read td').nth(1).dblclick()
  await live.waitFor()
  for (const [action, row, want, after] of [
    ['居中对齐', 1, source.replace('|---|', '|:---:|'), 1],
    ['Control+Enter', 1, source.replace('明天', '|  |  |  |\r\n明天'), 2],
    ['删除行', 2, source.replace('明天 | 走路 | 做饭\r\n', ''), 2],
    ['上方插入行', 3, source.replace('后天', '|  |  |  |\r\n后天'), 3],
  ]) {
    await live.locator('tr').nth(row).locator('td').nth(1).click()
    await key('End')
    assert.deepEqual(await selection(), [true, row, 1])
    if (action === 'Control+Enter') await key(action)
    else if (action === '居中对齐') await command(action).click()
    else {
      await command('表格行列操作').click()
      await page.locator('.menu button').filter({ hasText: action }).first().click()
    }
    await frame()
    const actual = await save()
    const caret = await selection()
    assert(actual.equals(bytes(want)), action)
    assert.deepEqual(caret, [true, after, 1], action)
    await key('Control+z')
    const restored = await save()
    assert(restored.equals(bytes(source)))
    assert.deepEqual(await selection(), [true, row, 1])
    await key('Control+y')
    assert((await save()).equals(actual))
    await key('Control+z')
    assert((await save()).equals(bytes(source)))
  }
  assert.deepEqual(errors, [])
  console.log('PASS align, insert and remove rows, keep mixed line endings and restore the active cell')
} finally {
  await quit()
}
