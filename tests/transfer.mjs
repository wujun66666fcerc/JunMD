import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'transfer-'))
const file = path.join(dir, '图文.md')
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const server = createServer((_, res) => {
  res.setHeader('Content-Type', 'image/png')
  res.end(png)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
server.unref()
const url = 'http://127.0.0.1:' + server.address().port + '/img.png'
const href = 'https://example.org/help?a=1&b=2#start'
const original = [
  '[说明](' + href + ') [本地](private.md) [邮件](mailto:help@example.org) data-picture=原文',
  '![' + url + '|60](<' + url + '> "标题")',
  '![说明|60][共用] ![第二处|60][共用]',
  '[共用]: ' + url,
].join('\n\n')
fs.writeFileSync(file, original)
const { page, quit, errors } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const failures = []
const check = (name, actual, expected) => {
  if (actual !== expected) failures.push([name, actual, expected])
}
try {
  await page.waitForFunction(() => {
    const photos = [...document.querySelectorAll('.read .photo img')]
    return photos.length === 3 && photos.every((img) => img.naturalWidth)
  })
  // Inspect the actual clipboard payload without writing the desktop clipboard.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'copy') return send(m)
      window.copied = m
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
    }
  })
  await key('Control+a')
  await key('Control+c')
  await page.waitForFunction(() => !!window.copied)
  const html = await page.evaluate(() => window.copied.html)
  check('web link', html.includes('href="' + href.replace('&', '&amp;') + '"'), true)
  check('mail', html.includes('href="mailto:help@example.org"'), true)
  check('local path', html.includes('private.md'), false)
  check('literal attribute', html.includes('data-picture=原文'), true)
  check('image placeholders', html.match(/<img src="junmd-image-\d-src"/g)?.length, 3)
  await key('Control+e')
  await page.waitForSelector('.live')
  for (const i of [0, 1]) {
    const img = page.locator('.live .photo img').nth(i)
    await img.click({ button: 'right' })
    await page.getByRole('button', { name: '保存到本地' }).click()
    await page.waitForFunction(
      (index) => document.querySelectorAll('.live .photo')[index]?.dataset.src.startsWith('img/jun-'),
      i,
    )
    await key('Control+s')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    const saved = fs.readFileSync(file, 'utf8')
    const local = saved.match(/img\/jun-\w+\.png/)?.[0]
    const expected = i
      ? original.replace('![说明|60][共用]', '![说明|60](<' + local + '>)')
      : original.replace('](<' + url + '>', '](<' + local + '>')
    check('image ' + i, saved, expected)
    assert.ok(local)
    assert.deepEqual(fs.readFileSync(path.join(dir, local)), png)
    await key('Control+z')
    await page.waitForSelector('.live .photo[data-src^="img/jun-"]', { state: 'detached' })
  }
  // Network completion after the user replaced a selection must not write
  // the stale image reference into the new text.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'image') return send(msg)
      chrome.webview.postMessage = send
      window.resumeDownload = () => send(msg)
    }
  })
  await page.locator('.live .photo img').first().click({ button: 'right' })
  await page.getByRole('button', { name: '保存到本地' }).click()
  await page.waitForFunction(() => !!window.resumeDownload)
  await page.locator('.live').focus()
  await key('Control+a')
  await page.keyboard.insertText('新的内容')
  await page.evaluate(() => window.resumeDownload())
  await page.getByText('原文已变化，图片已下载，未替换链接').waitFor()
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), '新的内容')
  await key('Control+z')
  await key('Control+/')
  await page.waitForSelector('.writer')
  await key('Control+End')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><title>图标 + 1</title></svg>'
  await page.evaluate((svg) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData(
      'text/html',
      '<img alt="图标" src="data:image/svg+xml,' + encodeURIComponent(svg) + '">',
    )
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
  }, svg)
  await page.waitForFunction(() => document.querySelector('.writer').value.includes('img/jun-'))
  const imported = (await page.locator('.writer').inputValue()).match(/img\/jun-\w+\.svg/)?.[0]
  check('paste SVG bytes', imported && fs.readFileSync(path.join(dir, imported), 'utf8'), svg)
  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
  console.log('PASS HTML links, untouched prose, localizing selected images, references and SVG paste')
} finally {
  server.close()
  await quit()
}
