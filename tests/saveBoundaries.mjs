import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'save-boundaries-'))
const file = path.join(dir, '连续书写.md')
const original = '\ufeff标题\r\n\r\n内容\n结尾'
const text = original.slice(1).replaceAll('\r\n', '\n')
const disk = () => fs.readFileSync(file, 'utf8')
const profile = (name) => path.basename(dir) + '/' + name
const state = (name) => JSON.parse(fs.readFileSync(path.join(root, profile(name), 'workspace.json'), 'utf8'))
const hold = () => {
  const post = chrome.webview.postMessage.bind(chrome.webview)
  chrome.webview.postMessage = (m) => {
    if (m.op !== 'save') return post(m)
    chrome.webview.postMessage = post
    window.releaseSave = () => post(m)
  }
}
async function edit(page, live = false) {
  await page.waitForSelector('.paper.read')
  await page.keyboard.press(live ? 'Control+e' : 'Control+/')
  await page.waitForSelector(live ? '.paper.live' : '.writer')
  await page.keyboard.press('Control+End')
}
async function undoSave(live) {
  const name = live ? 'live' : 'source'
  fs.writeFileSync(file, original)
  const { page, quit, errors } = await launch([file], profile(name))
  try {
    await edit(page, live)
    if (live) await page.evaluate(hold)
    await page.keyboard.type('ab')
    await page.keyboard.press('Control+s')
    if (live) await page.waitForFunction(() => !!window.releaseSave)
    else await page.waitForSelector('.filename[data-save-state="saved"]')
    await page.keyboard.type('cd')
    if (live) await page.evaluate(() => window.releaseSave())
    await page.waitForSelector('.filename[data-save-state="unsaved"]')
    assert.equal(disk(), original + 'ab')
    await page.keyboard.press('Control+z')
    if (live) await page.keyboard.press('Control+/')
    const value = () => page.locator('.writer').inputValue()
    assert.equal(await value(), text + 'ab', '撤销只回到刚保存的内容')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    await page.keyboard.press('Control+y')
    assert.equal(await value(), text + 'abcd')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    assert.equal(await value(), text, '保存前的连续输入仍可整组撤销')
    assert.deepEqual(errors, [])
    console.log('PASS undo across save', name)
  } finally {
    await quit()
  }
}
async function unavailable() {
  fs.writeFileSync(file, original)
  const name = 'missing'
  const first = await launch([file], profile(name))
  try {
    const { page } = first
    await edit(page)
    await page.evaluate(hold)
    await page.keyboard.type('x')
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => !!window.releaseSave)
    await page.keyboard.press('Control+z')
    await first.delay(750)
    assert.equal(Object.values(state(name).unsaved)[0]?.text, text)
  } finally {
    await first.quit(true)
  }
  fs.renameSync(file, file + '.away')
  const { page, quit, delay, errors } = await launch([], profile(name))
  try {
    await page.getByRole('button', { name: '恢复编辑' }).click()
    await page.waitForSelector('.problem')
    await delay(750)
    const pending = Object.values(state(name).unsaved)[0]
    fs.writeFileSync(file, '外部版本')
    await delay(1350)
    const last = await page.locator('.paper.read').innerText()
    console.log('unavailable on recovery', { retained: pending?.text === text, last })
    assert.ok(last.includes('结尾'), '外部版本不得替换未核对的恢复稿')
    assert.equal(pending?.text, text, '原件不可读时必须继续保留恢复稿')
    await page.waitForSelector('.filename[data-save-state="unsaved"]')
    await page.keyboard.press('Control+s')
    await delay(400)
    assert.equal(disk(), '外部版本')
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
async function continuous() {
  fs.writeFileSync(file, original)
  const name = 'continuous'
  const { page, quit, delay, errors } = await launch([file], profile(name))
  try {
    await edit(page)
    await delay(700)
    const start = Date.now()
    let count = 0
    while (Date.now() - start < 6500) {
      await page.keyboard.type('a')
      count++
      await delay(110)
    }
    const draft = Object.values(state(name).unsaved)[0]?.text
    console.log('continuous typing, saved of typed', draft ? draft.length - text.length : 0, count)
    assert.ok(draft?.startsWith(text + 'a'), '连续输入期间也需写入恢复稿')
    assert.equal(disk(), original)
    await page.waitForSelector('.filename[data-save-state="saved"]')
    assert.equal(disk(), original + 'a'.repeat(count))
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
async function retryAfterUndo() {
  fs.writeFileSync(file, original)
  const { page, quit, errors } = await launch([file], profile('retry'))
  try {
    await edit(page)
    await page.evaluate(() => {
      const post = chrome.webview.postMessage.bind(chrome.webview)
      chrome.webview.postMessage = (m) => {
        if (m.op !== 'save') return post(m)
        chrome.webview.postMessage = post
        chrome.webview.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, error: '首次写入失败' } }),
        )
      }
    })
    await page.keyboard.type('x')
    await page.keyboard.press('Control+s')
    await page.waitForSelector('.problem')
    await page.keyboard.press('Control+z')
    await page.waitForSelector('.filename[data-save-state="saved"]')
    await page.keyboard.press('Control+s')
    await page.keyboard.type('y')
    await page.waitForSelector('.filename[data-save-state="unsaved"]')
    await page.waitForSelector('.filename[data-save-state="saved"]', { timeout: 4500 })
    assert.equal(disk(), original + 'y')
    assert.equal(await page.locator('.problem').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS undoing a failed write does not disable autosave for future edits')
  } finally {
    await quit()
  }
}
for (const scenario of [
  retryAfterUndo,
  () => undoSave(false),
  () => undoSave(true),
  unavailable,
  continuous,
]) {
  try {
    await scenario()
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
