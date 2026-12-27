import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'reopen-'))
const file = path.join(dir, '山行.md')
const original = '\ufeff# 计划\r\n\r\n古松与溪水\n\n~~~js\nlet x = 2\n~~~\n\n末行'
const raw = (text) => text.slice(1).replaceAll('\r\n', '\n')
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
fs.writeFileSync(file, original)
const stateFile = path.join(profile, 'workspace.json')
fs.writeFileSync(
  stateFile,
  JSON.stringify({
    version: 1,
    started: true,
    records: {
      d: {
        id: 'd',
        path: file,
        name: '山行.md',
        notes: [],
        tags: [],
        assets: [],
        codeZoom: { [raw(original).indexOf('~~~')]: 140 },
      },
    },
  }),
)
const { page, delay, quit, errors, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const selection = () =>
  writer.evaluate((el) => [
    el.value.slice(el.selectionStart, el.selectionEnd),
    el.selectionDirection,
    el === document.activeElement,
  ])
const select = () =>
  writer.evaluate((el) => {
    el.focus()
    const a = el.value.indexOf('古松')
    el.setSelectionRange(a, a + 2, 'backward')
  })
const reopen = () =>
  page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    file,
  )
const failed = []
function check(name, actual, expected) {
  try {
    assert.deepEqual(actual, expected)
    console.log('PASS', name)
  } catch (e) {
    console.error('FAIL', name, e.message.slice(0, 200))
    failed.push(name)
  }
}
async function rawView() {
  if (!(await writer.isVisible())) {
    await key('Control+/')
    await writer.waitFor()
  }
}
try {
  await page.waitForSelector('.paper.read')
  await rawView()
  await key('Control+End')
  await page.keyboard.insertText('记')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  const current = original + '记'
  assert.equal(fs.readFileSync(file, 'utf8'), current)
  await select()
  const moved = path.join(dir, '临时.md')
  fs.renameSync(file, moved)
  await reopen()
  await delay(550)
  const visible = await writer.isVisible()
  check(
    'unreadable reopen retains the last good text and edit mode',
    visible && (await writer.inputValue()),
    raw(current),
  )
  if (visible) check('unreadable reopen keeps selection', await selection(), ['古松', 'backward', true])
  if (process.argv.includes('--shots')) await shot('reopen-missing')
  assert(!fs.existsSync(file))
  fs.renameSync(moved, file)
  await delay(1700)
  await rawView()
  await key('Control+z')
  check('undo survives an unavailable file', await writer.inputValue(), raw(original))
  await key('Control+y')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  await select()
  const external = current.replace('\ufeff', '\ufeff外部开头\r\n\r\n') + '\r\n\r\n外部结尾'
  fs.writeFileSync(file, external)
  await page.waitForFunction((v) => document.querySelector('.writer')?.value === v, raw(external))
  check('selection follows edits on both sides', await selection(), ['古松', 'backward', true])
  await delay(650)
  check(
    'zoom survives independent external changes',
    JSON.parse(fs.readFileSync(stateFile)).records.d.codeZoom,
    { [raw(external).indexOf('~~~')]: 140 },
  )
  const second = external.replace('外部开头', '再次更新')
  fs.writeFileSync(file, second)
  await reopen()
  await delay(500)
  check('explicit reopen keeps the editing view', await writer.isVisible(), true)
  await rawView()
  check('latest version shown', await writer.inputValue(), raw(second))
  await key('Control+z')
  check('explicit reopen is undoable', await writer.inputValue(), raw(external))
  await key('Control+y')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  check('disk contents', fs.readFileSync(file, 'utf8'), second)
  await key('Control+/')
  await page.waitForSelector('.paper.read')
  check(
    'code still rendered at original scale',
    await page.locator('.paper [data-code-at] .zoomGrip').first().getAttribute('aria-valuenow'),
    '140',
  )
  await rawView()
  // Reopening during truncate-and-rewrite must not create a blank undo entry.
  await select()
  fs.truncateSync(file, 0)
  await reopen()
  await delay(350)
  check('manual open respects a transient truncation', await writer.inputValue(), raw(second))
  fs.writeFileSync(file, second)
  await delay(1600)
  await key('Control+z')
  check('undo skips a transient truncation', await writer.inputValue(), raw(external))
  await key('Control+y')
  fs.truncateSync(file, 0)
  await reopen()
  await page.waitForFunction(() => document.querySelector('.writer')?.value === '')
  await key('Control+z')
  check('a sustained external clear is undoable', await writer.inputValue(), raw(second))
  await key('Control+y')
  check('redo returns to a real empty file', await writer.inputValue(), '')
  assert.deepEqual(errors, [])
  assert.deepEqual(failed, [])
} finally {
  await quit()
}
