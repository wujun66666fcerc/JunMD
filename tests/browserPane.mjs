import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'browser-pane-'))
const profile = path.join(path.basename(dir), 'data')
const mdFile = path.join(dir, 'notes.md')
fs.writeFileSync(mdFile, '# 浏览器对照笔记\n\n左侧阅读 Markdown，右侧浏览网页并保存快照。')

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>本地测试网页</title><style>body{font-family:Segoe UI,sans-serif;padding:24px}</style></head><body><h1>本地服务运行中</h1><p>这是一篇用于内置浏览器保存快照的示例网页。</p></body></html>',
  )
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + server.address().port + '/'

let app
try {
  app = await launch([mdFile], profile)
  const { page, delay, shot, errors } = app
  await page.locator('.paper.read h1').waitFor({ timeout: 10000 })

  // Open built-in browser from toolbar: splits beside the active Markdown pane.
  await page.getByRole('button', { name: '内置浏览器' }).click()
  await page.locator('.browserStart').waitFor({ timeout: 5000 })
  assert.equal(await page.locator('.paneSlot').count(), 2)

  // Maximize browser pane and restore.
  await page.getByRole('button', { name: '最大化此分区' }).last().click()
  await delay(200)
  assert.equal(await page.locator('.paneSlot[hidden]').count(), 1)
  await page.getByRole('button', { name: '还原分栏' }).click()
  await delay(200)
  assert.equal(await page.locator('.paneSlot[hidden]').count(), 0)

  // Double-click split divider resets ratio to 0.5 after dragging.
  const divider = page.locator('.split > i.row').first()
  const box = await divider.boundingBox()
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x - 100, box.y + box.height / 2)
  await page.mouse.up()
  await delay(150)
  await divider.dblclick()
  await delay(200)

  // Navigate to local HTTP server.
  await page.getByLabel('输入网址').fill(url)
  await page.getByRole('button', { name: '访问', exact: true }).click()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.paneTitle .paneTab span')].some((el) => el.textContent?.includes('本地测试网页')),
    undefined,
    { timeout: 15000 },
  )
  await delay(400)

  // Opening settings dialog hides child WebView2 shield layer cleanly.
  await page.getByRole('button', { name: '设置中心' }).click()
  await page.locator('.browserShield').waitFor({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.locator('.browserShield').waitFor({ state: 'detached', timeout: 5000 })

  // Save current webpage snapshot into library and open in split HTML reader.
  await page.getByRole('button', { name: '保存到文档库' }).click()
  await page.locator('.htmlFrame').waitFor({ timeout: 15000 })
  await delay(500)
  const htmlFrame = page.frameLocator('.htmlFrame')
  assert.ok((await htmlFrame.locator('h1').innerText()).includes('本地服务运行中'))
  await shot('browser-pane')

  assert.equal(errors.length, 0, 'no page errors: ' + errors.join('; '))
  console.log('PASS browserPane: split open, maximize/restore, divider dblclick, local HTTP nav, shield overlay, save snapshot to HTML')
} finally {
  await app?.quit()
  server.close()
}
