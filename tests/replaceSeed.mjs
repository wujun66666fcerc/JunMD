import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'seed-'))
const md = path.join(dir, '相邻重复.md')
const mode = process.argv.includes('--live') ? 'live' : process.argv.includes('--read') ? 'read' : 'raw'
const regex = process.argv.includes('--regex')
const original = '哒哒哒，前方哒哒。\n\n接着走。'
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
fs.writeFileSync(md, bytes(original))
const { page, errors, quit, shot } = await launch([md], path.basename(dir) + '/data')
try {
  const press = (k) => page.keyboard.press(k)
  const writer = page.locator('.writer')
  const query = page.locator('.find input').first()
  const sub = page.locator('.find input').last()
  const count = page.locator('.find small')
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  await page.waitForSelector('.paper.read p')
  if (mode === 'raw') await press('Control+/')
  if (mode === 'live') await press('Control+e')
  if (regex) {
    await press('Control+h')
    await button('正则表达式').click()
    await press('Escape')
  }
  if (mode === 'raw') {
    await writer.focus()
    await writer.evaluate((el) => el.setSelectionRange(1, 3, 'backward'))
  } else {
    const el = page.locator(mode === 'live' ? '.live :is(p[data-run], p [data-run])' : '.read p').first()
    await el.evaluate((e) => {
      const node = e.firstChild
      getSelection().setBaseAndExtent(node, 3, node, 1)
    })
  }
  if (process.argv.includes('--keys')) {
    await button('搜索').focus()
    await press('Enter')
    await press('ArrowDown')
    await press('Enter')
  } else if (process.argv.includes('--menu')) {
    await button('搜索').click()
    await page.locator('.menu button').filter({ hasText: '查找与替换' }).click()
  } else await press('Control+h')
  await query.waitFor()
  assert.equal(await query.inputValue(), '哒哒')
  await page.waitForFunction(() => document.querySelector('.find small')?.innerText?.endsWith('/2'))
  const preview =
    mode === 'raw'
      ? await page.evaluate(() => {
          const [r] = CSS.highlights.get('source-match')
          return [r.startOffset, r.endOffset]
        })
      : await page
          .locator('.find mark')
          .evaluate((e) => [e.previousSibling?.textContent, e.textContent, e.nextSibling?.textContent])
  assert.equal(await count.innerText(), '1/2')
  assert.deepEqual(preview, mode === 'raw' ? [1, 3] : ['哒', '哒哒', '，前方哒哒。'])
  if (process.argv.includes('--shots')) await shot('seed-' + mode)
  await press('Tab')
  await sub.fill('咚')
  await press('Enter')
  await page.locator('.find small').getByText('1/1').waitFor()
  await press('Escape')
  if (mode !== 'raw') await press('Control+/')
  const expected = '哒咚，前方哒哒。\n\n接着走。'
  assert.equal(await writer.inputValue(), expected)
  await press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(md, 'utf8'), bytes(expected))
  await press('Control+z')
  assert.equal(await writer.inputValue(), original)
  assert.deepEqual(await writer.evaluate((e) => [e.selectionStart, e.selectionEnd]), [1, 3])
  assert.equal(await writer.evaluate((e) => e.selectionDirection), 'backward')
  assert.deepEqual(errors, [])
  // With the same selection, replace all must use precisely the painted
  // non-overlapping matches, even when a search term starts one unit earlier.
  await press('Control+f')
  await count.getByText('1/2').waitFor()
  await press('Enter')
  assert.equal(await count.innerText(), '2/2')
  await press('Shift+Enter')
  await press('Control+h')
  await count.getByText('1/2').waitFor()
  await sub.fill('咚')
  await button('全部替换').click()
  await count.getByText('0/0').waitFor()
  assert.equal(await writer.inputValue(), '哒咚，前方咚。\n\n接着走。')
  await press('Escape')
  await press('Control+z')
  assert.equal(await writer.inputValue(), original)
  await press('Control+h')
  await count.getByText('1/2').waitFor()
  // An edited query must search across the old selection boundary.
  await query.fill(regex ? '^哒+，[^。]+。\\n\\n接着走。' : '哒哒哒')
  await count.getByText('1/1').waitFor()
  const range = await page.evaluate(() => {
    const [r] = CSS.highlights.get('source-match')
    return [r.startOffset, r.toString()]
  })
  assert.deepEqual(range, [0, regex ? original : '哒哒哒'])
  const edited = await query.inputValue()
  await press('Control+f')
  assert.equal(await query.inputValue(), edited)
  await press('Control+h')
  assert.equal(await query.inputValue(), edited)
  await button('搜索').click()
  await page.locator('.menu button').filter({ hasText: '查找当前文档' }).click()
  assert.equal(await query.inputValue(), edited)
  await press('Escape')
  await press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(md, 'utf8'), bytes(original))
  assert.deepEqual(errors, [])
  console.log('PASS selected match, backward undo, replace all and query change', mode, regex)
} finally {
  await quit()
}
