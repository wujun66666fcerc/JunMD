import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const sample =
  '上文\n\n| 日期 | 说明 |\n| --- | --- |\n| 今天 | ' +
  '长段落里逐字核对。'.repeat(160) +
  ' |\n| 明天 | 新增 |\n\n下文'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
const { page, quit, errors, shot, frame, key, live, save } = await openTable('记录', bytes(sample))
const target = live.locator('td').nth(1)
const toolbar = page.getByRole('toolbar', { name: '表格工具' })
async function point(where) {
  const scroll = await target.evaluate((td, where) => {
    const n = td.querySelector('[data-run]').firstChild
    const view = td.closest('.scroll')
    const v = view.getBoundingClientRect()
    const r = new Range()
    if (where === 'moveDown' || where === 'moveUp') {
      const y = where === 'moveUp' ? v.top + 6 : v.bottom - 46
      let lo = 0,
        hi = n.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        r.setStart(n, mid)
        r.collapse(true)
        if (r.getBoundingClientRect().top < y) lo = mid + 1
        else hi = mid
      }
      const before = view.scrollTop
      getSelection().collapse(n, lo)
      return before
    }
    r.setStart(n, Math.floor(n.length / 2))
    r.collapse(true)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
    view.scrollTop += r.getBoundingClientRect().top - (v.top + (where === 'above' ? 12 : v.height - 34))
  }, where)
  await frame()
  await toolbar.waitFor()
  if (scroll != null) assert.equal(await target.evaluate((td) => td.closest('.scroll').scrollTop), scroll)
  const status = await target.evaluate((td) => {
    const view = td.closest('.scroll').getBoundingClientRect()
    const rect = getSelection().getRangeAt(0).getBoundingClientRect()
    const tools = document.querySelector('.tableTools')
    const b = tools.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + 2, rect.top + rect.height / 2)
    return {
      visible: rect.top >= view.top - 1 && rect.bottom <= view.bottom + 1,
      blocked: !!hit?.closest('.tableTools'),
      buttons: [...tools.querySelectorAll('button')].filter((n) => {
        const box = n.getBoundingClientRect()
        return n.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      }).length,
      range: [view.top, rect.top, b.top, b.bottom, view.bottom].map(Math.round),
    }
  })
  return status
}
try {
  await page.setViewportSize({ width: 900, height: 560 })
  await page.locator('.paper.read p').first().dblclick()
  await target.waitFor()
  const misses = []
  for (const [w, h] of [
    [900, 560],
    [720, 420],
    [520, 360],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    await frame()
    for (const where of ['above', 'moveDown', 'moveUp', 'below', 'above']) {
      const result = await point(where)
      if (!result.visible || result.blocked || result.buttons !== 7) misses.push([w, h, where, result])
      if (process.argv.includes('--shots') && where === 'above') await shot('table-float-' + w)
    }
  }
  await page.keyboard.insertText('插')
  assert(
    (await save()).equals(
      bytes(
        sample.replace(
          '长段落里逐字核对。'.repeat(160),
          '长段落里逐字核对。'.repeat(80) + '插' + '长段落里逐字核对。'.repeat(80),
        ),
      ),
    ),
  )
  await key('Control+z')
  assert((await save()).equals(bytes(sample)))
  assert.deepEqual(errors, [])
  assert.deepEqual(misses, [])
  console.log(
    'PASS all seven tools avoid the caret when scrolling or moving in a wrapped cell, save and undo',
  )
} finally {
  await quit()
}
