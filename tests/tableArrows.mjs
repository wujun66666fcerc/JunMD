import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const content = '读到这里再往下。'.repeat(130)
const src = '| 分组 | 说明 |\n| --- | --- |\n| 上一行 | 起点 |\n| 中间 | ' + content + ' |\n| 末行 | 到达 |'
const { page, quit, errors, frame, key, live, save } = await openTable('长单元格', src)
const td = live.locator('td').nth(3)
const position = async (part, cell = td) => {
  await cell.evaluate((td, part) => {
    const n = td.querySelector('[data-run]').firstChild
    getSelection().collapse(n, Math.round(n.length * part))
    const r = getSelection().getRangeAt(0).getBoundingClientRect()
    const v = td.closest('.scroll')
    const b = v.getBoundingClientRect()
    v.scrollTop += r.top - b.top - b.height / 2
  }, part)
  await frame()
}
const current = () =>
  live.evaluate((el) => {
    const s = getSelection(),
      td = s.focusNode?.parentElement?.closest('td,th')
    const r = s.getRangeAt(0).getBoundingClientRect()
    return [td?.parentElement.rowIndex, td?.cellIndex, s.focusOffset, Math.round(r.top)]
  })
try {
  await page.setViewportSize({ width: 780, height: 505 })
  await page.locator('.paper.read td').first().dblclick()
  await live.waitFor()
  const mid = []
  for (const k of ['ArrowDown', 'ArrowUp']) {
    await position(0.5)
    const before = await current()
    await key(k)
    const after = await current()
    const sign = k === 'ArrowDown' ? 1 : -1
    mid.push(
      after[0] === 2 &&
        after[1] === 1 &&
        (after[2] - before[2]) * sign > 0 &&
        (after[3] - before[3]) * sign > 0,
    )
  }
  for (const [n, k, r] of [
    [0, 'ArrowUp', 1],
    [1, 'ArrowDown', 3],
    [0.5, 'Enter', 3],
    [0.5, 'Tab', 3],
  ]) {
    await position(n)
    await key(k)
    const state = await current()
    assert.deepEqual(state.slice(0, 2), [r, k === 'Tab' ? 0 : 1])
  }
  for (const [k, r] of [
    ['ArrowDown', 3],
    ['ArrowUp', 1],
  ]) {
    await position(0.5, live.locator('td').nth(2))
    await key(k)
    assert.deepEqual((await current()).slice(0, 2), [r, 0])
  }
  assert.equal((await save()).toString(), src)
  assert.deepEqual(errors, [])
  assert.deepEqual(mid, [true, true])
  console.log('PASS visual-line arrows, short adjacent cells, edges, Enter and Tab')
} finally {
  await quit()
}
