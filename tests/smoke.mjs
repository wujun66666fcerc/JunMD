import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const app = await launch([], 'smoke' + Date.now()),
  { page, shot } = app
try {
  await page.waitForSelector('.welcome')
  console.log(
    await page.evaluate(() => [
      location.href,
      document.body.innerText.slice(0, 300),
      innerWidth,
      innerHeight,
    ]),
  )
  await shot('start')
  const file = path.join(root, '使用示例.md')
  fs.writeFileSync(
    file,
    '# JunMD 使用示例\n\n这是一个用于验证冷启动、阅读与原位编辑的示例文档。\n\n## 功能概览\n\n- 支持 **Markdown** 实时渲染\n- 支持原文无损保存\n',
  )
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    file,
  )
  await page.waitForSelector('.paper.read section')
  const title = await page.locator('.paper.read h1').first().innerText()
  assert(title.trim() && fs.readFileSync(file, 'utf8').includes(title.trim()))
  console.log(
    await page.evaluate(() => [
      document.body.innerText.slice(0, 260),
      document.querySelectorAll('.paper section').length,
    ]),
  )
  await shot('read')
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.live')
  await page.locator('.paper p').first().click()
  // The heading marker is hidden by WebView's asynchronous selectionchange.
  await page.locator('.paper.live h1 .headingPrefix').first().waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.paper.live h1').first().innerText(), title)
  assert.deepEqual(app.errors, [])
  await shot('edit')
} finally {
  await app.quit()
}
