import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'compare-versions-'))
const file = path.join(dir, '两地校稿.md')
const rows = Array.from({ length: 830 }, (_, i) => `第${i + 1}行  雪后初晴，远处的山坡有积雪。`)
rows[466] = '约好在下午三点碰面。'
rows[712] = '行程 🗻  先去北边'
const source = rows.join('\n')
const raw = (text) => '\ufeff' + text.replace('\n', '\r\n')
const one = source.replace('三点', '四点')
const mine = one.replace('先去北边', '先去南边')
const theirs = source.replace('三点', '五点').replace('行程 🗻  先去北边', '行程 🌄  先去东边')
fs.writeFileSync(file, raw(source))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/profile')
const button = (name) => page.getByRole('button', { name, exact: true })
const press = (key) => page.keyboard.press(key)
const writer = page.locator('.writer')
const dialog = page.getByRole('dialog', { name: '对比版本' })
const columns = dialog.getByRole('textbox')
const picture = (name) => process.argv.includes('--shots') && shot('compare-' + name)
async function replace(needle, text) {
  await writer.evaluate((el, needle) => {
    const at = el.value.indexOf(needle)
    if (at < 0) throw Error('缺少样稿标记')
    el.setSelectionRange(at, at + needle.length)
  }, needle)
  await page.keyboard.insertText(text)
}
try {
  await page.waitForSelector('.paper.read')
  await press('Control+/')
  await writer.waitFor()
  await replace('三点', '四点')
  await replace('先去北边', '先去南边')
  assert.equal(await writer.inputValue(), mine)
  fs.writeFileSync(file, theirs.replaceAll('\n', '\r\n'))
  await press('Control+s')
  await page.waitForSelector('.problem')
  const start = Date.now()
  await button('对比版本').click()
  await columns.last().filter({ hasText: '五点' }).waitFor()
  const ms = Date.now() - start
  await picture('open')
  const scroll = await columns.evaluateAll((els) => els.map((el) => el.scrollTop))
  console.log('open comparison, ms and scroll positions', ms, scroll)
  assert.deepEqual(await columns.allTextContents(), [mine, theirs])
  assert.ok(scroll.length === 2 && scroll.every((n) => n > 0), '两侧应直接显示首处不同的文字')
  const changes = () =>
    columns.evaluateAll((els) =>
      els.map((el) => {
        const mark = el.querySelector('mark[aria-current="true"]')
        const line = mark.getBoundingClientRect()
        const view = el.getBoundingClientRect()
        if (line.top < view.top || line.bottom > view.bottom) throw Error('差异不在可见区域')
        return mark.textContent
      }),
    )
  assert.deepEqual(await changes(), ['四', '五'])
  await button('下一处差异').click()
  assert.deepEqual(await changes(), ['🗻  先去南', '🌄  先去东'])
  await button('上一处差异').click()
  assert.deepEqual(await changes(), ['四', '五'])
  await columns.last().focus()
  await press('F7')
  assert.deepEqual(await changes(), ['🗻  先去南', '🌄  先去东'])
  await press('Shift+F7')
  assert.deepEqual(await changes(), ['四', '五'])
  const tops = () => columns.evaluateAll((els) => els.map((el) => el.scrollTop))
  const before = await tops()
  await columns.first().evaluate((el) => el.scrollBy(0, 125))
  await page.waitForFunction(
    (y) => document.querySelectorAll('.compare pre')[1].scrollTop > y + 120,
    before[1],
  )
  await columns.last().evaluate((el) => el.scrollBy(0, -125))
  await page.waitForFunction(
    (y) => Math.abs(document.querySelector('.compare pre').scrollTop - y) < 2,
    before[0],
  )
  await columns.first().focus()
  await press('Control+a')
  assert.equal(await page.evaluate(() => getSelection().toString()), mine)
  await press('Escape')
  assert.equal(await writer.inputValue(), mine)
  await page.setViewportSize({ width: 600, height: 490 })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await button('对比版本').click()
  await dialog.locator('mark[aria-current="true"]').first().waitFor()
  assert.deepEqual(await changes(), ['四', '五'])
  assert.ok(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
  )
  await picture('small')
  await button('采用磁盘版本').click()
  await button('确定').click()
  await page.waitForFunction((expected) => document.querySelector('.writer')?.value === expected, theirs)
  await writer.focus()
  await press('Control+z')
  assert.equal(await writer.inputValue(), mine)
  await press('Control+z')
  assert.equal(await writer.inputValue(), one, '采用磁盘版本后仍能继续撤销之前的修改')
  await press('Control+y')
  assert.equal(await writer.inputValue(), mine)
  await press('Control+y')
  assert.equal(await writer.inputValue(), theirs)
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), theirs.replaceAll('\n', '\r\n'))
  assert.deepEqual(errors, [])
  console.log('PASS compare contextual differences, select, narrow layout, checked adoption and history')
} finally {
  await quit()
}
