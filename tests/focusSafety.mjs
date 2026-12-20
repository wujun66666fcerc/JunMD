import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'focus-'))
const file = path.join(dir, '焦点.md')
fs.writeFileSync(file, '\ufeff开头\r\n结尾')
const app = await launch([file], path.basename(dir) + '/data')
const { page, delay, errors } = app
try {
  await page.locator('.paper.read').waitFor()
  await page.keyboard.press('Control+/')
  const writer = page.locator('.writer')
  await writer.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('待办')
  const edited = await writer.inputValue()
  assert.equal(edited, '开头\n结尾待办')
  await page.keyboard.press('Control+Shift+f')
  const filter = page.locator('.filters [aria-label="标签"]')
  await filter.focus()
  await page.keyboard.press('Control+z')
  const undo = await writer.inputValue()
  await filter.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '不应写入')
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await delay(150)
  const paste = await writer.inputValue()
  assert.deepEqual({ undo, paste }, { undo: edited, paste: edited }, '搜索筛选器上的操作不能修改正文')
  await page.keyboard.press('Escape')
  await page.locator('.global').waitFor({ state: 'hidden' })
  await writer.focus()
  await page.keyboard.press('Control+z')
  assert.equal(await writer.inputValue(), '开头\n结尾')
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+s')
  for (let i = 0; i < 40 && !fs.readFileSync(file, 'utf8').endsWith('待办'); i++) await delay(50)
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeff开头\r\n结尾待办')
  assert.deepEqual(errors, [])
  console.log('PASS search controls isolate undo and paste, preserve writer history and BOM/CRLF')
} finally {
  await app.quit()
}
