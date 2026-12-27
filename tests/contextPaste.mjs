import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

import { requireClipboardBackup } from './qaRuntime.mjs'

const real = process.argv.includes('--clipboard') // Only via tests/check.ps1 contextPaste.
if (real) requireClipboardBackup(import.meta.url)
const dir = fs.mkdtempSync(path.join(root, 'contextPaste-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '摘录.md')
const original = '\ufeff开头正文\r\n\r\n结尾'
fs.writeFileSync(file, original)
const app = await launch([file], profile)
const { page, errors, shot } = app
page.setDefaultTimeout(4000)
const key = (name) => page.keyboard.press(name)
const paste = page.locator('.menu button').filter({ hasText: /^粘贴/ })
const memo = page.locator('.bubble textarea')
const writer = page.locator('.writer')
async function open(target, position) {
  await target.click({ button: 'right', position })
  assert.equal(await paste.count(), 1, '右键应显示一项粘贴 ' + target)
}
async function copy(text) {
  // Supply our own sample without putting a hidden input into the app's tab order.
  await page.evaluate((value) => {
    const listener = (e) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      e.clipboardData.setData('text/plain', value)
    }
    window.addEventListener('copy', listener, { once: true, capture: true })
    if (!document.execCommand('copy')) throw Error('样稿复制失败')
    // Never import another application's clipboard data into the fixture.
    window.addEventListener(
      'paste',
      (event) => {
        if (event.clipboardData.getData('text/plain').replaceAll('\r', '') === value) return
        event.preventDefault()
        event.stopImmediatePropagation()
        throw Error('测试期间剪贴板已变化')
      },
      { once: true, capture: true },
    )
  }, text)
}
async function value(field, expected) {
  await page.waitForFunction(
    ([selector, value]) => document.querySelector(selector)?.value === value,
    [field, expected],
  )
}
try {
  await page
    .locator('.paper.read p')
    .first()
    .evaluate((el) => {
      getSelection().selectAllChildren(el)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await page.locator('.annotator').getByRole('button', { name: '写心得' }).click()
  await memo.fill('原始内容')
  await memo.selectText()
  await open(memo, { x: 26, y: 16 })
  await shot('context-paste')
  await key('Escape')
  assert.equal(await paste.count(), 0)
  assert(
    await memo.evaluate(
      (el) => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === 4,
    ),
  )
  if (real) {
    await page.evaluate(() => {
      window.pasted = []
      window.addEventListener('paste', (e) => window.pasted.push([e.isTrusted, e.target.tagName]), true)
    })
    await copy('新心得\n第二行')
    await open(memo, { x: 26, y: 16 })
    const start = performance.now()
    await paste.click()
    await value('.bubble textarea', '新心得\n第二行')
    console.log('PASS trusted memo paste (ms)', Math.round(performance.now() - start))
    assert.deepEqual(await page.evaluate(() => window.pasted), [[true, 'TEXTAREA']])
    await key('Control+z')
    assert.equal(await memo.inputValue(), '原始内容')
    await key('Control+y')
    await value('.bubble textarea', '新心得\n第二行')
    const tag = page.locator('.bubble [aria-label="笔记标签"]')
    // Move focus after the command leaves the field but before the host handles it.
    await open(memo)
    await page.evaluate(() => {
      const native = chrome.webview,
        send = native.postMessage.bind(native)
      native.postMessage = (msg) => {
        if (msg.op === 'paste') {
          native.postMessage = send
          document.querySelector('.bubble input').focus()
        }
        send(msg)
      }
    })
    await paste.click()
    await page.waitForFunction(() => window.pasted.length === 2)
    assert.equal(await tag.inputValue(), '')
    assert.equal(await memo.inputValue(), '新心得\n第二行')
    await copy('春天，山川\n春天')
    await open(tag)
    await paste.click()
    await page.locator('.bubble .tagChip').nth(1).waitFor()
    assert.equal(await page.locator('.bubble .tagChip').count(), 2)
  }
  await key('Escape')
  await memo.waitFor({ state: 'hidden' })
  if (real) {
    await page.locator('mark[data-note]').first().click()
    await value('.bubble textarea', '新心得\n第二行')
    assert.equal(await page.locator('.bubble .tagChip').count(), 2)
    await key('Escape')
  }
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  await page.locator('button.filename').click()
  await page.getByText('编辑文档标签', { exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '文档标签' })
  await open(dialog.locator('input'))
  assert(await dialog.locator('.menu').isVisible())
  if (real) {
    await copy('文档标签样稿')
    await paste.click()
    await value('dialog[open] input', '文档标签样稿')
  } else await key('Escape')
  await dialog.getByRole('button', { name: '取消' }).click()
  await page.locator('.treeRow').filter({ hasText: '摘录.md' }).press('F2')
  const rename = page.locator('.treeRow input')
  await open(rename, { x: 10, y: 12 })
  assert.equal(await page.locator('.menu button').count(), 1)
  if (real) {
    await copy('新文件名')
    await paste.click()
    await value('.treeRow input', '新文件名')
  } else await key('Escape')
  await rename.press('Escape')
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  await key('Control+Shift+f')
  await open(page.locator('.global input').first())
  if (real) {
    await copy('全文检索')
    await key('Enter')
    await value('.global input', '全文检索')
  } else await key('Escape')
  await page.locator('.global input:focus').waitFor()
  await key('Escape')
  await page.locator('.global').waitFor({ state: 'hidden' })
  await key('Control+/')
  await writer.focus()
  await key('Control+f')
  const find = page.locator('input[aria-label="查找当前文档"]')
  await open(find)
  await key('Escape')
  await page.getByRole('button', { name: '展开替换' }).click()
  const replace = page.locator('input[aria-label="替换为"]')
  await open(replace)
  if (real) {
    await copy('只在替换框')
    await paste.click()
    await value('input[aria-label="替换为"]', '只在替换框')
    assert.equal(await writer.inputValue(), '开头正文\n\n结尾')
  } else await key('Escape')
  await key('Escape')
  await find.waitFor({ state: 'hidden' })
  await writer.focus()
  await writer.selectText()
  await open(writer, { x: 24, y: 14 })
  assert.equal(await page.locator('.menu button').filter({ hasText: /^复制/ }).count(), 1)
  if (real) {
    await copy('替换正文')
    await paste.click()
    await value('.writer', '替换正文')
    await key('Control+z')
    await value('.writer', '开头正文\n\n结尾')
  } else await key('Escape')
  await key('Control+/')
  const read = page.locator('.paper.read p').last()
  await read.waitFor()
  const point = await read.evaluate((el) => {
    const range = new Range()
    range.setStart(el.firstChild, 1)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    return [rect.left, rect.top + rect.height / 2]
  })
  await page.mouse.click(...point, { button: 'right' })
  await paste.waitFor()
  if (real) {
    await copy('原位')
    await paste.click()
    await page.locator('.paper.live').getByText('结原位尾', { exact: true }).first().waitFor()
    await key('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    assert.equal(fs.readFileSync(file, 'utf8'), original.replace('结尾', '结原位尾'))
    await key('Control+z')
    await key('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    assert.equal(fs.readFileSync(file, 'utf8'), original)
    console.log('PASS modal, rename, Enter, reading position, save, undo and exact BOM/CRLF')
  } else await key('Escape')
  await page.evaluate(() => {
    for (const spec of [
      'textarea readonly',
      'input disabled',
      'input type=range',
      'input type=checkbox',
      'input type=file',
    ]) {
      const el = document.createElement('div')
      el.innerHTML = '<' + spec + '>'
      document.body.append(el)
      el.firstChild.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      el.remove()
    }
  })
  assert.equal(await paste.count(), 0)
  // The driver exits without the normal window close. Wait for deferred private state writes.
  if (real) {
    const state = path.join(dir, 'data', 'workspace.json')
    const note = () =>
      Object.values(JSON.parse(fs.readFileSync(state, 'utf8')).records).find((record) => record.path === file)
        ?.notes[0]
    for (let i = 0; i < 60 && note()?.tags.length !== 2; i++) await app.delay(50)
    assert.equal(note().memo, '新心得\n第二行')
    assert.deepEqual(note().tags, ['春天', '山川'])
  }
  assert.deepEqual(errors, [])
  console.log('PASS memo, search and source menus, Escape, selection and Markdown isolation')
} finally {
  await app.quit()
  // The WebView clipboard owner can outlive the WinForms process briefly.
  if (real) await app.delay(1000)
}
