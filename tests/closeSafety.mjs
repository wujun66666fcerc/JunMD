import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'close-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '输入.md')
const image = path.join(dir, '插图.svg')
fs.copyFileSync('tests/sample.svg', image)
fs.writeFileSync(file, '起始段落。\n')
const { page, delay, quit, errors } = await launch([file], profile)
const closing = () =>
  page.evaluate(() =>
    chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'closing' } })),
  )
const disk = () => JSON.parse(fs.readFileSync(path.join(root, profile, 'workspace.json'))).records
try {
  await page.locator('.paper.read').waitFor()
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.restoreHost = () => {
      chrome.webview.postMessage = send
    }
    window.exits = 0
    chrome.webview.postMessage = (msg) => {
      if (msg.op === 'exit') {
        window.exits++
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: msg.id } }))
      } else if (msg.op === 'state' && window.holdState) {
        window.holdState = false
        window.resumeState = () => send(msg)
      } else if (msg.op === 'exists') {
        window.resumePaste = () => send(msg)
      } else send(msg)
    }
  })
  await page.locator('.paper p').evaluate((el) => {
    const r = new Range()
    r.selectNodeContents(el)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.getByRole('button', { name: '写心得' }).click()
  await page.locator('.bubble textarea').fill('刚刚输入')
  await page.locator('.bubble input').fill('关窗前最后一个标签')
  await closing()
  await page.waitForFunction(() => window.exits === 1)
  const saved = Object.values(disk())[0].notes[0]
  assert.equal(saved.kind, 'highlight')
  assert.equal(saved.memo, '刚刚输入')
  if (await page.locator('.bubble').count()) await page.locator('.bubble [aria-label="完成"]').click()
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').focus()
  await page.keyboard.press('Control+End')
  await page.evaluate((src) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', src)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  }, image)
  await page.waitForFunction(() => !!window.resumePaste)
  await page.keyboard.press('Control+w')
  await delay(100)
  assert.equal(await page.locator('.paper.live').count(), 1, '粘贴期间关闭分区会丢失图片')
  await page.keyboard.press('Control+e')
  await delay(100)
  assert.equal(await page.locator('.paper.live').count(), 1, '粘贴期间切回阅读会丢失图片')
  await closing()
  await delay(250)
  const during = await page.evaluate(() => window.exits)
  await page.evaluate(() => window.resumePaste())
  await page.locator('.photo').waitFor()
  await closing()
  await page.waitForFunction((n) => window.exits > n, during)
  assert.match(fs.readFileSync(file, 'utf8'), /插图\.svg/)
  await page.evaluate(() => {
    window.holdState = true
  })
  await closing()
  await page.waitForFunction(() => !!window.resumeState)
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('退出前输入')
  await page.evaluate(() => window.resumeState())
  await delay(250)
  const late = await page.evaluate(() => window.exits)
  await closing()
  await page.waitForFunction((n) => window.exits > n, late)
  assert.match(fs.readFileSync(file, 'utf8'), /^退出前输入/)
  assert.deepEqual({ during, late, tags: saved.tags }, { during: 1, late: 2, tags: ['关窗前最后一个标签'] })
  assert.deepEqual(errors, [])
  console.log(
    'PASS closing commits the last private tag, defers exit during image paste, flushes the finished edit',
  )
} finally {
  await page.evaluate(() => window.restoreHost?.()).catch(() => {})
  await quit()
}
