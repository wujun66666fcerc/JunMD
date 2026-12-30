import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'firstSave-'))
const original = path.join(dir, '原文.md')
let dest
fs.writeFileSync(original, '原文')
const { page, quit, errors, delay } = await launch([original], path.basename(dir) + '/profile')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(80)
}
const status = (state) =>
  page.waitForSelector('.filename[data-save-state="' + state + '"]', { timeout: 5300 })
const disk = () => fs.readFileSync(dest, 'utf8')
try {
  await page.waitForSelector('.paper.read')
  await key('Control+n')
  await page.waitForSelector('.paper.live', { timeout: 3500 })
  dest = await page.locator('.treeRow[aria-current=page]').getAttribute('title')
  assert.match(
    path.relative(path.join(dir, 'profile', 'UserData', 'Home'), dest),
    /^doc-[a-f0-9]{32}\\新建文档\.md$/,
  )
  assert.equal(fs.existsSync(dest), true, 'Ctrl+N 应立即在独立配置下创建 Home 文档')
  await page.keyboard.insertText('第一份')
  // Hold the first content write. Both writes use the real native host.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'save') return send(m)
      chrome.webview.postMessage = send
      window.finishFirstSave = () => send(m)
    }
  })
  await key('Control+s')
  await status('saving')
  await page.waitForFunction(() => typeof window.finishFirstSave === 'function')
  await page.keyboard.insertText('继续输入')
  await page.evaluate(() => window.finishFirstSave())
  await status('unsaved')
  assert.equal(disk(), '第一份')
  await status('saved')
  assert.equal(disk(), '第一份继续输入')
  assert.equal(fs.readFileSync(original, 'utf8'), '原文')
  // A failed save disables automatic writes. When the user resolves the
  // failure, edits received during that write need the new disk hash too.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    let fail = true
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'save') return send(m)
      if (fail) {
        fail = false
        return chrome.webview.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, error: '测试目录暂时不可写' } }),
        )
      }
      chrome.webview.postMessage = send
      window.completeManual = () => send(m)
    }
  })
  await page.keyboard.insertText('。')
  await key('Control+s')
  await page.getByText('测试目录暂时不可写', { exact: true }).first().waitFor({ timeout: 2200 })
  assert.equal(disk(), '第一份继续输入')
  await key('Control+s')
  await status('saving')
  await page.keyboard.insertText('后续')
  await page.evaluate(() => window.completeManual())
  await status('unsaved')
  assert.equal(disk(), '第一份继续输入。')
  await status('saved')
  assert.equal(disk(), '第一份继续输入。后续')
  assert.deepEqual(errors, [])
  console.log('PASS first save and manual error recovery preserve later edits automatically')
} catch (e) {
  console.log(
    'first save',
    fs.existsSync(dest) && disk(),
    await page.evaluate(() => [
      document.querySelector('.filename')?.dataset.saveState,
      document.querySelector('.live')?.innerText,
    ]),
  )
  throw e
} finally {
  await quit()
}
