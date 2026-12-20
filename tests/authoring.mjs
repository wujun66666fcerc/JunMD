import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'authoring-')),
  file = path.join(dir, '查找.md')
const original = '甲 A1 a22 A333'
fs.writeFileSync(file, original)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const writer = page.locator('.writer')
try {
  await page.waitForSelector('.read')
  await key('Control+/')
  await key('Control+h')
  const query = page.locator('.find input').first()
  await query.fill('A')
  await btn('区分大小写').click()
  assert.equal(await page.locator('.find small').innerText(), '1/2')
  await btn('正则表达式').click()
  await query.fill('A[0-9]+')
  await page.locator('.find small').getByText('1/2').waitFor()
  await shot('authoring-search')
  await query.fill('[')
  await page
    .locator('.find')
    .getByText(/正则表达式有误/)
    .waitFor()
  assert.ok(await btn('全部替换').isDisabled())
  await query.fill('^')
  await page
    .locator('.find')
    .getByText(/匹配空文本/)
    .waitFor()
  assert.ok(await btn('全部替换').isDisabled())
  await query.fill('A[0-9]+')
  await page.locator('.find small').getByText('1/2').waitFor()
  await page.locator('.find input').last().fill('项')
  await btn('全部替换').click()
  assert.equal(await writer.inputValue(), '甲 项 a22 项')
  await key('Control+z')
  await key('Escape')
  await page.locator('.find').waitFor({ state: 'detached' })
  assert.equal(await writer.inputValue(), original)
  await btn('设置中心').click()
  await page.getByLabel('自动补全括号').check()
  await page.getByLabel('自动补全 Markdown 符号').check()
  await shot('authoring-settings')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await writer.focus()
  for (const live of [false, true]) {
    if (live) {
      await key('Control+/')
      await key('Control+e')
      await page.waitForSelector('.live')
    }
    await key('Control+End')
    await page.keyboard.type('[')
    await key('Control+s')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    assert.equal(fs.readFileSync(file, 'utf8'), original + '[]')
    await key('Backspace')
    await page.keyboard.type('**加粗（')
    await key('Control+s')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    assert.equal(fs.readFileSync(file, 'utf8'), original + '**加粗（）**')
    await page.keyboard.type('示例）**')
    await key('Control+s')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    assert.equal(fs.readFileSync(file, 'utf8'), original + '**加粗（示例）**')
    if (!live) {
      await key('Control+a')
      await page.keyboard.insertText(original)
    }
  }
  assert.deepEqual(errors, [])
  console.log('PASS opt-in pairs, skipping generated closers, case and regex replace')
} finally {
  await quit()
}
