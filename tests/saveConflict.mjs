import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'race-view-'))
const folder = path.join(dir, '原件')
fs.mkdirSync(folder)
const file = path.join(folder, '草稿.md')
const orig = '留作旧版。',
  external = '另一编辑器的正文。',
  edit = '我的修改。'
fs.writeFileSync(file, orig)
const { page, errors, quit, delay, shot } = await launch([file], path.basename(dir) + '/profile')
let watcher
try {
  await page.locator('.paper.read p').waitFor()
  await page.setViewportSize({ width: 960, height: 600 })
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op === 'reveal') {
        window.backup = msg.path
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: msg.id } }))
      } else send(msg)
    }
  })
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').focus()
  await page.keyboard.press('Control+End')
  let won = false,
    tries = 0
  watcher = fs.watch(folder, (_, n) => {
    if (!n?.endsWith('.tmp') || won) return
    const until = performance.now() + 45
    while (performance.now() < until) {
      try {
        fs.writeFileSync(file, external, { flag: 'wx' })
        won = true
        break
      } catch (e) {
        if (!['EPERM', 'EBUSY', 'EEXIST', 'ENOENT'].includes(e.code)) throw e
      }
    }
  })
  while (!won && tries < 6) {
    tries++
    await page.keyboard.insertText(edit)
    await page.keyboard.press('Control+s')
    await delay(200)
  }
  watcher.close()
  assert.equal(won, true)
  const bar = page.locator('.problem')
  await bar.waitFor()
  if (process.argv.includes('--shots')) await shot('race-view')
  assert.deepEqual(await bar.locator('button').allTextContents(), ['定位备份', '对比版本', '另存'])
  assert.equal(fs.readFileSync(file, 'utf8'), external)
  assert.equal(await page.locator('.paper.live p').first().innerText(), orig + edit.repeat(tries))
  const locate = bar.getByRole('button', { name: '定位备份' })
  assert.equal(await locate.count(), 1)
  await locate.click()
  const saved = await page.evaluate(() => window.backup)
  assert.equal(path.dirname(saved), folder)
  assert.equal(fs.readFileSync(saved, 'utf8'), orig + edit.repeat(tries - 1))
  await page.setViewportSize({ width: 520, height: 470 })
  if (process.argv.includes('--shots')) await shot('race-view-narrow')
  assert(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  // A second Ctrl+S should not lose access to the only original.
  await page.evaluate(() => {
    window.backup = null
    chrome.webview.addEventListener('message', ({ data }) => {
      if (data.error?.includes('外部版本')) window.retried = true
    })
  })
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => window.retried)
  assert.equal(await locate.count(), 1)
  await locate.click()
  assert.equal(await page.evaluate(() => window.backup), saved)
  await bar.getByRole('button', { name: '对比版本' }).click()
  await page.getByRole('dialog').filter({ hasText: external }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), external)
  assert.deepEqual(errors, [])
  console.log(
    'PASS editor kept local changes, reveal points to previous file, compare opens external version',
  )
} finally {
  watcher?.close()
  await quit()
}
