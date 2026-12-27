import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'fork-'))
const original = path.join(dir, '原稿.md'),
  copy = path.join(dir, '副本', '新稿.md')
const text = '抬头\n\n~~~js\nconst x = 1\n~~~\n\n$$\nx+1\n$$\n\n原文'
const value = (s) => ({
  codeZoom: { [s.indexOf('~~~')]: 140 },
  codeSize: { [s.indexOf('~~~')]: { width: 410, leading: 1.4 } },
  formulaZoom: { [s.indexOf('$$')]: 125 },
})
const data = path.join(dir, 'profile')
const state = path.join(data, 'workspace.json')
const records = () => Object.values(JSON.parse(fs.readFileSync(state, 'utf8')).records)
const get = (file) => records().find((m) => m.path === file)
const read = (file) => fs.readFileSync(file, 'utf8')
const sizing = ({ codeZoom, codeSize, formulaZoom }) => ({ codeZoom, codeSize, formulaZoom })
fs.mkdirSync(data)
fs.mkdirSync(path.dirname(copy))
fs.writeFileSync(original, text)
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records: {
      d: { id: 'd', path: original, name: '原稿.md', notes: [], tags: [], assets: [], ...value(text) },
    },
  }),
)
const { page, quit, delay, errors } = await launch([original], path.relative(root, data))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const failures = []
const check = (name, actual, expected) => {
  try {
    assert.deepEqual(actual, expected)
    console.log('PASS', name)
  } catch (e) {
    console.error('FAIL', name, e.message.slice(0, 300))
    failures.push(name)
  }
}
try {
  await page.waitForSelector('.paper.read')
  await key('Control+/')
  await writer.waitFor()
  await page.evaluate((copy) => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op === 'destination') {
        native.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, result: { path: copy, hash: '' } } }),
        )
        return
      }
      if (m.op === 'save' && m.path === copy && !window.delayed) {
        window.delayed = true
        window.finish = () => send(m)
        return
      }
      send(m)
    }
  }, copy)
  await key('Control+Home')
  await page.keyboard.insertText('仅副本')
  await key('Control+Shift+s')
  await page.waitForFunction(() => window.finish !== undefined)
  await key('Control+Home')
  await page.keyboard.insertText('新增')
  await page.evaluate(() => window.finish())
  await page.waitForSelector('.filename[data-save-state=saved]', { timeout: 6000 })
  await delay(650)
  const next = '新增仅副本' + text
  check('source bytes', read(original), text)
  check('copy bytes', read(copy), next)
  check('two distinct items', records().length, 2)
  check('copy block sizes', sizing(get(copy)), value(next))
  check('original block sizes', sizing(get(original)), value(text))
  check('errors', errors, [])
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
for (const file of [original, copy]) {
  const app = await launch([file], path.relative(root, data))
  try {
    await app.page.waitForSelector('.paper.read')
    const code = app.page.locator('.paper [data-code-at]').first()
    const math = app.page.locator('.paper [data-math-at]').first()
    assert.equal(await code.locator('.zoomGrip').getAttribute('aria-valuenow'), '140')
    assert.equal(await code.evaluate((el) => el.style.getPropertyValue('--code-width')), '410px')
    assert.equal(await math.locator('.zoomGrip').getAttribute('aria-valuenow'), '125')
    if (process.argv.includes('--shots')) await app.shot(file === original ? 'fork-original' : 'fork-copy')
    assert.deepEqual(app.errors, [])
    console.log('PASS reopened', path.basename(file), 'retains code width and zoom, formula zoom')
  } finally {
    await app.quit()
  }
}
