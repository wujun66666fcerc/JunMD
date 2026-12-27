import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { lockSample } from './fileLock.mjs'

const failed = process.argv.includes('--failed')
const queued = process.argv.includes('--queued') || failed
let release
const dir = fs.mkdtempSync(path.join(root, 'webview-recovery-'))
const file = path.join(dir, '渲染恢复.md')
const profile = path.basename(dir) + '/data'
const state = path.join(dir, 'data/workspace.json')
const original = '原件'
const saved = process.argv.includes('--saved')
const text = original + '中断前的内容'
const prompt = (page) => page.getByRole('dialog', { name: '发现未保存的草稿' })
async function waitForSave() {
  for (let i = 0; i < 100 && fs.readFileSync(file, 'utf8') === original; i++) await app.delay(50)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
}
fs.writeFileSync(file, original)
const app = await launch([file], profile)
let recovered, observer
try {
  const { page, ctx, delay } = app
  await page.locator('.paper.read').waitFor()
  // Windows may keep the renderer alive until after autosave. Hold only
  // this first page's document write, never the real workspace snapshot.
  if (!saved)
    await page.evaluate(() => {
      const post = chrome.webview.postMessage.bind(chrome.webview)
      chrome.webview.postMessage = (m) => {
        if (m.op !== 'save') post(m)
      }
    })
  await page.keyboard.press('Control+/')
  const writer = page.locator('.writer')
  await writer.focus()
  await page.keyboard.press('Control+End')
  if (queued) {
    // Allow reads of the old file but hold up atomic replacement. Do
    // not interrupt the page until the new draft is in the native queue.
    for (let i = 0; i < 40 && !fs.existsSync(state); i++) await delay(50)
    await delay(500)
    assert.equal(fs.existsSync(state), true)
    release = await lockSample(state, true)
    if (failed)
      await page.evaluate(() => {
        const send = chrome.webview.postMessage.bind(chrome.webview)
        const pending = new Set()
        chrome.webview.postMessage = (msg) => {
          if (msg.op === 'state') pending.add(msg.id)
          send(msg)
        }
        chrome.webview.addEventListener('message', ({ data }) => {
          if (pending.delete(data.id) && data.error) window.failedSnapshot = data.error
        })
      })
  }
  await page.keyboard.insertText('中断前的内容')
  let draft
  for (let i = 0; i < 30 && !draft; i++) {
    await delay(40)
    try {
      draft = Object.values(JSON.parse(fs.readFileSync(queued ? state + '.tmp' : state, 'utf8')).unsaved)[0]
        ?.text
    } catch (e) {
      if (!(e instanceof SyntaxError) && !['ENOENT', 'EBUSY', 'EPERM'].includes(e.code)) throw e
    }
  }
  assert.equal(draft, text)
  if (failed) {
    await page.waitForFunction(() => window.failedSnapshot, undefined, { timeout: 6000 })
    assert.match(await page.evaluate(() => window.failedSnapshot), /workspace\.json/)
  }
  if (saved) await waitForSave()
  else assert.equal(fs.readFileSync(file, 'utf8'), original)
  const browserFailure = process.argv.includes('--browser')
  const cdp = browserFailure ? await app.browser.newBrowserCDPSession() : await ctx.newCDPSession(page)
  const crash = browserFailure
    ? app.ctx.waitForEvent('close', { timeout: 8000 })
    : page.waitForEvent('crash', { timeout: 8000 })
  cdp.send(browserFailure ? 'Browser.crash' : 'Page.crash').catch(() => {})
  await crash
  const at = performance.now()
  if (queued) {
    if (!failed) await delay(245)
    await release()
    console.log('lock released after', Math.round(performance.now() - at), 'ms')
  }
  await delay(1000)
  observer = await app.reconnect(!browserFailure)
  const pages = () => observer.contexts()[0].pages()

  for (let i = 0; i < 120 && !recovered; i++) {
    await delay(100)
    for (const p of pages()) {
      const ready = saved ? p.locator('.paper.read p').filter({ hasText: text }) : prompt(p)
      if (await ready.isVisible().catch(() => false)) recovered = p
    }
  }
  if (!recovered)
    console.log(
      pages().map((p) => p.url()),
      await pages()[0]
        ?.locator('body')
        .innerText({ timeout: 1000 })
        .catch((e) => e.message),
    )
  assert.ok(recovered, 'WebView 中断后应能在原窗口重新打开工作区')
  console.log(saved ? 'Reopen saved text ms' : 'Recovery dialog ms', Math.round(performance.now() - at))
  if (saved) {
    assert.equal(await prompt(recovered).count(), 0)
    assert.equal(fs.readFileSync(file, 'utf8'), text)
  } else {
    if (queued) {
      const written = () =>
        Object.values(JSON.parse(fs.readFileSync(state, 'utf8')).unsaved).some((v) => v.text === text)
      for (let i = 0; i < 60 && !written(); i++) await delay(50)
      assert(written(), '恢复提示尚未选择之前也应把等待中的草稿写回工作区')
    }
    await recovered.getByText('恢复编辑', { exact: true }).click()
    const resumed = recovered.locator('.writer:focus')
    await resumed.waitFor({ timeout: 4000 })
    assert.equal(await resumed.inputValue(), text)
    assert.deepEqual(await resumed.evaluate((el) => [el.selectionStart, el.selectionEnd]), [
      text.length,
      text.length,
    ])
    assert.equal(fs.readFileSync(file, 'utf8'), original)
    await recovered.keyboard.press('Control+s')
    await waitForSave()
  }
  assert.equal(app.child.exitCode, null)
  console.log(
    'PASS',
    browserFailure ? 'browser' : 'renderer',
    saved ? 'opened saved text without a draft' : 'recovered draft, original untouched until save',
  )
} finally {
  await release?.()
  if (recovered)
    await recovered.evaluate(() => chrome.webview.postMessage({ id: 0, op: 'exit' })).catch(() => {})
  await observer?.close().catch(() => {})
  await app.delay(500)
  await app.quit(app.child.exitCode === null)
}
