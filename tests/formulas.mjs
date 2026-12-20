import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'math-'))
const file = path.join(dir, '分隔符.md')
const source = [
  '前一行\n$$12$$\n后一行',
  '甲$$34$$乙 $z$',
  '$$56$$后面还有正文',
  '|甲|乙|\n|---|---|\n|前$$78$$后|单元格|',
  '- 列表\n  $$90$$\n- 末项',
  '下一段\n$$\nx^2\n$$\n后文',
  '> 引用\n> $$\n> 13\n> $$',
  '末尾',
].join('\n\n')
fs.writeFileSync(file, source)
const { page, delay, quit, errors } = await launch([file], path.basename(dir) + '/data')
const press = async (key) => {
  await page.keyboard.press(key)
  await delay(65)
}
const read = () => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const save = async (expected) => {
  await press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(read(), expected)
}
const formula = (label) => page.locator('[data-formula="' + label + '"] .katex')
const check = async () => {
  assert.equal(await page.locator('.paper .katex').count(), 8)
  assert.equal(await page.locator('.paper .formula').count(), 4)
  assert.equal(await page.locator('.paper .inlineFormula').count(), 4)
  assert.equal(await page.locator('.paper [data-ui]').filter({ hasText: '公式未完成' }).count(), 0)
}
try {
  await page.setViewportSize({ width: 1330, height: 1080 })
  await page.waitForSelector('.paper.read')
  await check()
  for (const [label, marker] of [
    ['13', '$$\n> '],
    ['12', '$$'],
    ['34', '$$'],
    ['z', '$'],
    ['56', '$$'],
    ['78', '$$'],
    ['90', '$$'],
    ['x^2', '$$\n'],
  ]) {
    const el =
      label === 'x^2'
        ? page.locator('.formula .katex').nth(2)
        : label === '13'
          ? page.locator('blockquote .formula .katex')
          : formula(label)
    await el.dblclick()
    await page.waitForSelector('.paper.live')
    await delay(90)
    const offset = await page.evaluate(() => {
      const r = getSelection().getRangeAt(0),
        run = r.startContainer.parentElement.closest('[data-run]')
      return Number(run?.closest('section').dataset.from) + Number(run?.dataset.run) + r.startOffset
    })
    assert.equal(offset, source.indexOf(marker + label) + marker.length, label)
    await press('Control+a')
    assert.equal(await page.evaluate(() => getSelection().toString()), label)
    await page.keyboard.insertText('abc')
    await save(source.replace(label, 'abc'))
    await press('Control+z')
    await save(source)
    await press('Control+e')
    await page.waitForSelector('.paper.read')
    await check()
    console.log('PASS caret at formula body, scoped replace and exact undo', label)
  }
  const dest = page.getByText('末尾', { exact: true })
  await formula('34').dragTo(dest, { targetPosition: { x: 1, y: 14 } })
  await save(source.replace('$$34$$', '').replace('末尾', () => '$$34$$末尾'))
  await check()
  await press('Control+z')
  await save(source)
  await press('Control+e')
  await dest.dblclick()
  await press('End')
  const paste = '是$$12$$，紧接正文。\n$$15$$\n下一行'
  await page.evaluate((value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, paste)
  await save(source + paste)
  assert.equal(await formula('12').count(), 2)
  assert.equal(await formula('15').count(), 1)
  await press('Control+z')
  await save(source)
  await press('End')
  await press('Shift+Enter')
  for (const c of '$$12$$') await page.keyboard.insertText(c)
  await save(source + '\n$$12$$')
  await press('Control+e')
  assert.equal(await page.locator('.formula .katex').count(), 5)
  assert.equal(await formula('12').count(), 2)
  console.log('PASS drag, undo, Shift+Enter and character input')
  const writer = page.locator('.writer')
  await press('Control+e')
  await page.locator('.top [aria-label="设置中心"]').click()
  await page.getByRole('button', { name: '源码对照模式' }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  for (const label of ['12', '34', 'z', '56', '78', '90', 'x^2', '13']) {
    await writer.evaluate((input, label) => {
      const i = input.value.indexOf(label) + 1
      input.focus()
      input.setSelectionRange(i, i)
    }, label)
    await press('Control+a')
    assert.equal(await writer.evaluate((n) => n.value.slice(n.selectionStart, n.selectionEnd)), label)
  }
  assert.deepEqual(errors, [])
  console.log('PASS comparison formula selection')
} finally {
  await quit()
}
const reopened = await launch([file], path.basename(dir) + '/reopen')
try {
  await reopened.page.waitForSelector('.paper.read')
  assert.equal(await reopened.page.locator('.paper .katex').count(), 9)
  assert.equal(await reopened.page.locator('[data-formula="12"]').count(), 2)
  assert.equal(read(), source + '\n$$12$$')
  assert.deepEqual(reopened.errors, [])
  console.log('PASS paste, undo and reopen saved formula in a fresh process')
} finally {
  await reopened.quit()
}
