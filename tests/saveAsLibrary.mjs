import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'copy-library-'))
const src = path.join(dir, '原稿.md')
fs.writeFileSync(src, '原文')
const { page, quit, errors, delay, shot } = await launch([src], path.basename(dir) + '/profile')
const key = (k) => page.keyboard.press(k)
const tree = page.getByRole('tree', { name: '文档目录' })
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const selected = () => tree.locator('.treeRow[aria-selected=true]').allTextContents()
const failures = []
const check = (name, got, want) => {
  try {
    assert.deepEqual(got, want)
    console.log('PASS', name)
  } catch (e) {
    console.error('FAIL', name, e.message.slice(0, 250))
    failures.push(name)
  }
}
async function save(name) {
  const dest = path.join(dir, name)
  await page.evaluate((path) => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op !== 'destination') return send(m)
      native.postMessage = send
      native.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: { path, hash: '' } } }))
    }
  }, dest)
  await key('Control+Shift+s')
  await page.locator('.filename').filter({ hasText: name }).waitFor()
  await delay(100)
  assert.equal(fs.readFileSync(dest, 'utf8'), '原文')
}
try {
  await page.waitForSelector('.paper.read')
  await tree.waitFor()
  await save('第一版.md')
  check('the highlighted row follows the active copy', await selected(), ['第一版.md'])
  check('current item matches the title', await tree.locator('[aria-current=page]').allTextContents(), [
    '第一版.md',
  ])
  if (process.argv.includes('--shots')) await shot('save-as-library')
  await button('文档库').click()
  await tree.waitFor({ state: 'hidden' })
  await save('第二版.md')
  check('hidden library remains hidden', await tree.isVisible(), false)
  await button('文档库').click()
  await tree.waitFor()
  await button('多选').click()
  await tree.locator('.treeRow.leaf').filter({ hasText: '原稿.md' }).click()
  await tree.locator('.treeRow.leaf').filter({ hasText: '第一版.md' }).click()
  const before = await selected()
  assert.equal(before.length, 2)
  await page.locator('.paper.read p').click()
  await save('第三版.md')
  check('unrelated multi-selection survives', await selected(), before)
  await button('取消多选').click()
  check('leaving multi-selection shows latest copy', await selected(), ['第三版.md'])
  assert.equal(fs.readFileSync(src, 'utf8'), '原文')
  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
