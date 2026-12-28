import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'mixed-endings-'))
const file = path.join(dir, '原稿.md')
const copy = path.join(dir, '空行.md')
const bom = '\ufeff'
const source = '开头\r\n甲行\r临时\n乙行\n丙行\r丁行\r\n尾行'
const visible = (s) => s.replace(/\r\n?/g, '\n')
const text = visible(source)
const check = (file, body) => assert.equal(fs.readFileSync(file, 'utf8'), bom + body)
fs.writeFileSync(file, bom + source)
const app = await launch([file], path.basename(dir) + '/data')
const { page, errors } = app
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const saved = () => page.locator('.filename[data-save-state=saved]').waitFor()
async function save() {
  await key('Control+s')
  await saved()
}
async function select(at, n = 0) {
  await writer.evaluate(
    (w, [a, b]) => {
      w.focus()
      w.setSelectionRange(a, b)
    },
    [at, at + n],
  )
}
async function retype(next, expected) {
  await select(text.indexOf(next) - 1)
  await key('Delete')
  await key('Enter')
  assert.equal(await writer.inputValue(), expected)
}
try {
  await page.locator('.paper.read').waitFor()
  await key('Control+/')
  await writer.waitFor()
  await page.evaluate((dest) => {
    const native = chrome.webview
    const send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op === 'destination') {
        native.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, result: { path: dest, hash: '' } } }),
        )
        return
      }
      if (m.op === 'save' && !window.release) {
        window.release = () => send(m)
        return
      }
      send(m)
    }
  }, copy)
  await retype('丙行', text)
  await saved()
  await key('Control+End')
  await page.keyboard.insertText('先')
  await key('Control+s')
  await page.waitForFunction(() => !!window.release)
  await retype('丁行', text + '先')
  await key('Control+End')
  await page.keyboard.insertText('后')
  await page.evaluate(() => window.release())
  await save()
  check(file, source + '先后')
  await key('Control+End')
  await page.keyboard.insertText('续')
  const suffix = '先后续'
  await retype('临时', text + suffix)
  await save()
  check(file, source + suffix)
  console.log('PASS retyped line ending before, during and after a write')
  await select(text.indexOf('临时'), 2)
  await key('Delete')
  await key('Control+Shift+s')
  await page.locator('.filename').filter({ hasText: '空行.md' }).waitFor()
  await saved()
  const fork = source.replace('临时', '\r') + suffix
  check(file, source + suffix)
  check(copy, fork)
  await key('Control+z')
  await save()
  check(copy, source + suffix)
  await key('Control+y')
  await save()
  check(copy, fork)
  console.log('PASS adjacent CR and LF remain two breaks in the copy, undo and redo')
  // Replace only line separators behind the open editor. Wait until its
  // normal file watcher sees the bytes, without a fixed sleep.
  const external = '开头\n甲行\r\n\n乙行\r丙行\n丁行\r\n尾行' + suffix
  assert.equal(visible(external), visible(fork))
  await page.evaluate((expected) => {
    chrome.webview.addEventListener('message', (e) => {
      if (e.data.result?.data?.text === expected) window.refreshed = true
    })
  }, external)
  fs.writeFileSync(copy + '.tmp', bom + external)
  fs.renameSync(copy + '.tmp', copy)
  await page.waitForFunction(() => window.refreshed)
  await key('Control+z')
  await save()
  check(copy, external.replace('\r\n\n', '\r\n临时\n'))
  await key('Control+y')
  await save()
  check(copy, external)
  check(file, source + suffix)
  assert.deepEqual(errors, [])
  console.log('PASS earlier text history follows the external line format')
} finally {
  await app.quit()
}
const reopened = await launch([copy], path.basename(dir) + '/reopen')
try {
  const paper = reopened.page.locator('.paper.read')
  await paper.waitFor()
  assert.equal(await paper.locator('p').count(), 2)
  await reopened.page.keyboard.press('Control+/')
  assert.equal(await reopened.page.locator('.writer').inputValue(), text.replace('临时', '') + '先后续')
  assert.deepEqual(reopened.errors, [])
  console.log('PASS original paragraph boundary survives reopening')
} finally {
  await reopened.quit()
}
