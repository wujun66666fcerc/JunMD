import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const cols = 14
const row = 32
const col = cols - 1
const n = process.argv.includes('--short') ? 36 : 80
const labels = Array.from({ length: cols }, (_, i) => '列' + i)
const rows = Array.from({ length: n }, (_, i) =>
  labels.map((l, j) => (j === col ? '汇总' + i : l + '月' + i)),
)
const line = (xs) => '| ' + xs.join(' | ') + ' |'
const original = '本周\n\n' + [labels, labels.map(() => '---'), ...rows].map(line).join('\n') + '\n\n末尾。'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
const { page, live, key, save, errors, quit, frame, shot, delay } = await openTable(
  '本周宽表',
  bytes(original),
)
const target = page.locator('.paper tbody tr').nth(row).locator('td').nth(col)

async function verify(msg, inLive = true) {
  await frame()
  const view = await target.evaluate((td, live) => {
    const wide = td.closest('.wide'),
      viewport = wide.getBoundingClientRect(),
      box = td.getBoundingClientRect()
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null
    const source = td.querySelector('[data-run]')?.firstChild ?? td.firstChild
    const glyph = new Range()
    glyph.setStart(source, 0)
    glyph.setEnd(source, 1)
    const caret = (live ? range : glyph)?.getBoundingClientRect()
    const visible =
      !!caret &&
      caret.left >= viewport.left - 1 &&
      caret.right <= viewport.right + 1 &&
      caret.height > 0 &&
      caret.top >= 0 &&
      caret.bottom < innerHeight
    return {
      visible: visible && (!live || td.contains(getSelection().focusNode)),
      x: box.left,
      scroll: wide.scrollLeft,
    }
  }, inLive)
  assert(view.visible, msg + ' ' + JSON.stringify(view))
  if (process.argv.includes('--shots') && ['enter', 'resize', 'leave'].includes(msg))
    await shot('wide-' + msg)
  return view.x
}
try {
  await page.setViewportSize({ width: 1060, height: 732 })
  await target.evaluate((td) => td.scrollIntoView({ block: 'center', inline: 'end' }))
  const x = await verify('reading', false)
  await target.dblclick()
  await live.waitFor()
  assert(Math.abs((await verify('enter')) - x) < 2)
  await key('End')
  await verify('key')
  await page.keyboard.insertText('好')
  await verify('typing')
  await delay(220)
  await verify('pause')
  await page.setViewportSize({ width: 795, height: 696 })
  await frame()
  await verify('resize')
  await page.keyboard.insertText('了')
  await verify('after')
  await page.keyboard.insertText('。')
  const after = await verify('next')
  await key('Control+e')
  await page.locator('.paper.read').waitFor()
  assert(Math.abs((await verify('leave', false)) - after) < 2)
  await key('Control+e')
  await live.waitFor()
  await verify('return')
  await target.evaluate((td) => (td.closest('.wide').scrollLeft = 0))
  await frame()
  await page.setViewportSize({ width: 718, height: 600 })
  await frame()
  assert.equal(await target.evaluate((td) => td.closest('.wide').scrollLeft), 0)
  await key('ArrowLeft')
  await verify('manual')
  await target.dblclick()
  await page.locator('.paper.read').waitFor({ timeout: 4000 })
  await verify('double', false)
  const disk = await save()
  assert(
    disk.equals(bytes(original.replace('汇总32 |', '汇总32好了。 |'))),
    disk.toString().split('\n')[row + 4],
  )
  assert.deepEqual(errors, [])
  console.log('PASS double click, resize, scroll away, return to the caret and save the last column')
} finally {
  await quit()
}
