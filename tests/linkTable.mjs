import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-table-'))
const file = path.join(dir, '日程.md')
const heading = '本周|下周'
const source = '## ' + heading + '\n\n| 内容 | 时间 |\n| --- | --- |\n| 看记录 | 明早 |\n\n最后一行。'
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
const dest = '(#' + encodeURIComponent('本周下周') + ')'
fs.writeFileSync(file, bytes(source))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/work')
const key = async (k) => {
  await page.keyboard.press(k)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
}
const save = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
}
const choose = async () => {
  await page.locator('dialog input').fill(heading)
  await key('Enter')
  await save()
}
try {
  page.setDefaultTimeout(4000)
  const first = page.locator('.paper.read td').first()
  const point = await first.evaluate((td) => {
    const t = document.createTreeWalker(td, NodeFilter.SHOW_TEXT).nextNode()
    const r = new Range()
    r.setStart(t, 1)
    r.collapse(true)
    const b = r.getBoundingClientRect()
    return { x: b.left, y: b.top + b.height / 2 }
  })
  await page.mouse.click(point.x, point.y, { button: 'right' })
  await page.locator('.menu button').filter({ hasText: '插入内链' }).first().click()
  await choose()
  const linked = source.replace('看记录', '看[本周\\|下周]' + dest + '记录')
  await key('Control+End')
  const cells = await page.locator('.paper.live td').allInnerTexts()
  console.log('table', cells, fs.readFileSync(file, 'utf8').split('\n')[4])
  if (process.argv.includes('--shots')) await shot('link-table')
  assert(fs.readFileSync(file).equals(bytes(linked)))
  assert.deepEqual(
    cells.map((t) => t.trim()),
    ['看' + heading + '记录', '明早'],
  )
  await key('Control+e')
  assert.equal(await first.locator('a').innerText(), heading)
  await key('Control+e')
  await key('Control+z')
  await save()
  assert(fs.readFileSync(file).equals(bytes(source)))
  await key('Control+/')
  const writer = page.locator('.writer')
  for (const [where, expected] of [
    ['看', linked],
    ['最后', source.replace('最后', '最后[' + heading + ']' + dest)],
  ]) {
    await writer.evaluate(
      (el, at) => {
        el.focus()
        el.setSelectionRange(at, at)
      },
      source.indexOf(where) + where.length,
    )
    await key('Control+k')
    await choose()
    assert(fs.readFileSync(file).equals(bytes(expected)))
    await key('Control+z')
    await save()
    assert(fs.readFileSync(file).equals(bytes(source)))
  }
  await writer.evaluate((el) => {
    const start = el.value.indexOf('看记录')
    el.setSelectionRange(start, start + 7)
  })
  await key('Control+k')
  assert.equal(await page.locator('dialog input').count(), 0)
  await save()
  assert(fs.readFileSync(file).equals(bytes(source)))
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
