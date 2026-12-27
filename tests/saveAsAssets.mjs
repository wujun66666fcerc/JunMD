import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'asset-copy-'))
const source = path.join(dir, '原稿.md')
const dest = path.join(dir, '副本 乙', '副本.md')
fs.mkdirSync(path.dirname(dest))
fs.writeFileSync(source, '图例')
const { page, quit, errors } = await launch([source], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
try {
  await page.waitForSelector('.read')
  await key('Control+/')
  await writer.waitFor()
  await key('Control+End')
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData(
      'text/html',
      '<img alt="图" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=">',
    )
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  })
  await page.waitForFunction(() => document.querySelector('.writer').value.includes('img/jun-'))
  const asset = (await writer.inputValue()).match(/jun-\w+\.png/)[0]
  await key('Control+End')
  await page.keyboard.insertText('\n\n~~~text\n' + asset + '\n~~~')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  const expected = fs.readFileSync(source, 'utf8')
  // Only the destination picker is replaced. Copy and save both use the native host.
  await page.evaluate((path) => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'destination') return send(m)
      chrome.webview.dispatchEvent(
        new MessageEvent('message', { data: { id: m.id, result: { path, hash: '' } } }),
      )
    }
  }, dest)
  const targetDir = path.join(path.dirname(dest), 'img')
  fs.mkdirSync(targetDir)
  const conflict = path.join(targetDir, asset)
  fs.writeFileSync(conflict, '不同内容')
  await key('Control+Shift+s')
  await page.locator('.problem').filter({ hasText: '图片重名' }).waitFor()
  assert.equal(fs.readFileSync(conflict, 'utf8'), '不同内容')
  assert.equal(fs.existsSync(dest), false)
  fs.renameSync(conflict, path.join(targetDir, '原有.png'))
  await page.getByRole('button', { name: '重新另存' }).click()
  await page.locator('.filename').filter({ hasText: '副本.md' }).waitFor()
  assert.equal(await page.locator('.problem').count(), 0)
  const copy = fs.readFileSync(dest, 'utf8')
  assert.equal(copy.split('~~~')[1], expected.split('~~~')[1])
  assert.equal(copy, expected)
  assert.equal(fs.readFileSync(source, 'utf8'), expected)
  assert.deepEqual(
    fs.readFileSync(path.join(path.dirname(dest), 'img', asset)),
    fs.readFileSync(path.join(dir, 'img', asset)),
  )
  // Dismissing the destination picker should leave the normal save timer armed.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'destination') return send(m)
      window.cancelled = true
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: null } }))
    }
  })
  await writer.focus()
  await key('Control+End')
  await page.keyboard.insertText('继续输入')
  await key('Control+Shift+s')
  await page.waitForFunction(() => window.cancelled)
  await page.waitForSelector('.filename[data-save-state="saved"]', { timeout: 4500 })
  assert.equal(fs.readFileSync(dest, 'utf8'), copy + '继续输入')
  assert.equal(fs.readFileSync(source, 'utf8'), expected)
  assert.deepEqual(errors, [])
  console.log('PASS Save As retains image links and literal filenames')
} finally {
  await quit()
}
