import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'relink-'))
const file = path.join(dir, '计划.md'),
  target = path.join(dir, '下周.md')
const original = '旧计划\n\n晨读'
fs.writeFileSync(file, original)
const data = path.join(dir, 'profile')
const { page, quit, delay, errors } = await launch([file], path.relative(root, data))
const writer = page.locator('.writer')
const button = () => page.locator('.problem').getByRole('button', { name: '重新定位', exact: true })
const disk = () => fs.readFileSync(target, 'utf8')
const linked = () =>
  Object.values(JSON.parse(fs.readFileSync(path.join(data, 'workspace.json'))).records).map((m) => m.path)
try {
  await page.waitForSelector('.paper.read')
  await page.keyboard.press('Control+/')
  await writer.waitFor()
  fs.renameSync(file, target)
  await page.evaluate((target) => {
    const native = chrome.webview
    const send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op === 'choose') {
        native.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: [target] } }))
        return
      }
      if (m.op === 'read' && m.path === target) {
        window.continueRead = () => {
          delete window.continueRead
          send(m)
        }
        return
      }
      send(m)
    }
  }, target)
  await button().waitFor({ timeout: 4500 })
  await button().click()
  await page.waitForFunction(() => window.continueRead !== undefined)
  await writer.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('未保存')
  await page.evaluate(() => window.continueRead())
  await delay(650)
  assert.equal(await writer.inputValue(), original + '未保存')
  assert.equal(disk(), original)
  assert(!fs.existsSync(file))
  assert.deepEqual(linked(), [file])
  await page.keyboard.press('Control+z')
  await button().click()
  await page.waitForFunction(() => window.continueRead !== undefined)
  await page.evaluate(() => window.continueRead())
  await page.locator('.problem').waitFor({ state: 'hidden' })
  await delay(650)
  assert.deepEqual(linked(), [target])
  assert.equal(disk(), original)
  assert.deepEqual(errors, [])
  console.log('PASS delayed relink preserves local edits, retry after undo updates the path without writing')
} finally {
  await quit()
}
