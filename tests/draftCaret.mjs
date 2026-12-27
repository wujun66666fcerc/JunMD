import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { waitForWorkspace } from './fileLock.mjs'
import { releases } from '../src/releases.ts'
const mode = process.argv.includes('--live') ? 'live' : process.argv.includes('--compare') ? 'compare' : 'raw'
const dir = fs.mkdtempSync(path.join(root, 'draft-caret-'))
const file = path.join(dir, '未完的笔记.md')
const source = Array.from({ length: 260 }, (_, i) => '第 ' + i + ' 站，沿江看月亮。').join('\n\n')
const target = source.indexOf('沿江', source.indexOf('第 175 站'))
const inserted = '傍晚'
const edited = source.slice(0, target) + inserted + source.slice(target)
const at = target + inserted.length
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
const state = path.join(dir, 'workspace.json')
fs.writeFileSync(file, bytes(source))
fs.writeFileSync(
  state,
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: mode === 'compare' } }),
)
const split = process.argv.includes('--split')
const upgrade = process.argv.includes('--upgrade')
const live = mode === 'live'
const selector = live ? '.paper.live' : '.writer'
const first = await launch([file], path.basename(dir))
try {
  const { page } = first
  await page.waitForSelector('.paper.read')
  if (split) {
    await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
    await page.locator('.paneTab').first().click()
  }
  await page.keyboard.press(mode === 'raw' ? 'Control+/' : 'Control+e')
  const edit = page.locator(selector)
  await edit.focus()
  if (live) {
    await edit
      .locator('p')
      .filter({ hasText: '第 175 站' })
      .evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const at = n.data.indexOf('沿江')
          if (at >= 0) {
            el.scrollIntoView({ block: 'center' })
            getSelection().collapse(n, at)
            return
          }
        }
        throw Error('missing passage')
      })
  } else await edit.evaluate((e, at) => e.setSelectionRange(at, at), target)
  await page.keyboard.insertText(inserted)
  if (!live) await edit.evaluate((e, at) => e.setSelectionRange(at, at + 2, 'backward'), at)
  if (split) await page.locator('.paneTab').last().click()
  const ws = await waitForWorkspace(state, (s) =>
    Object.values(s.unsaved ?? {}).some((d) => d.text === edited),
  )
  if (split) assert.equal(Object.values(ws.unsaved)[0].cursor?.pane, ws.layout.a.pane.id)
  assert.equal(fs.readFileSync(file, 'utf8') === bytes(source), true)
} finally {
  await first.quit()
}
if (process.argv.includes('--review')) {
  const app = await launch([], path.basename(dir))
  try {
    const { page } = app
    await page.getByRole('button', { name: '恢复编辑' }).click()
    await page.locator(selector + ':focus').waitFor()
    await page.keyboard.press('Control+e')
    await page.locator('.paper.read').waitFor()
    await app.delay(600)
    assert.equal(
      fs.readFileSync(file, 'utf8') === bytes(source),
      true,
      'returning to reading must not replace the original',
    )
    await page
      .evaluate(() =>
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'closing' } })),
      )
      .catch(() => {})
    for (let i = 0; i < 64 && app.child.exitCode === null; i++) await app.delay(65)
    assert.equal(app.child.exitCode, 0)
    assert.equal(
      fs.readFileSync(file, 'utf8') === bytes(source),
      true,
      'close after review keeps local version',
    )
    assert.equal(Object.values(JSON.parse(fs.readFileSync(state, 'utf8')).unsaved)[0].text === edited, true)
    console.log('PASS review and close retains untouched draft')
  } finally {
    await app.quit()
  }
}
if (split) {
  const ws = JSON.parse(fs.readFileSync(state, 'utf8'))
  ws.unsaved.discard = { text: '另一份', hash: '', eol: '\n', encoding: 'utf-8' }
  fs.writeFileSync(state, JSON.stringify(ws))
}
if (upgrade) fs.writeFileSync(path.join(dir, 'used-versions'), releases[1][0])
const second = await launch([], path.basename(dir))
try {
  const { page, errors, shot } = second
  const dialog = page.getByRole('dialog', { name: '发现未保存的草稿' })
  await dialog.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '恢复编辑')
  await page.keyboard.press('Enter')
  if (split) {
    await dialog.getByText('未命名文档').waitFor()
    await dialog.getByText('放弃草稿').click()
    await dialog.getByText('确认放弃').click()
  }
  await dialog.waitFor({ state: 'detached' })
  if (upgrade) {
    const notice = page.getByRole('dialog', { name: 'JunMD 已更新' })
    await notice.getByText('知道了').click()
    await notice.waitFor({ state: 'detached' })
  }
  const edit = page.locator(selector + ':focus')
  await edit.waitFor({ timeout: 1700 })
  if (split)
    assert.equal(await edit.evaluate((e) => e.closest('.pane') === document.querySelector('.pane')), true)
  if (process.argv.includes('--shots')) await shot('draft-position-' + mode)
  if (!live)
    assert.deepEqual(
      await edit.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [at, at + 2, 'backward'],
    )
  const visible = await edit.evaluate((el) => {
    if (el.classList.contains('writer')) {
      const sheet = el.parentElement
      const view = el.closest('.sourceScroll')
      const style = getComputedStyle(sheet, '::before')
      const top = sheet.getBoundingClientRect().top - view.getBoundingClientRect().top + parseFloat(style.top)
      return top >= -1 && top + parseFloat(style.height) <= view.clientHeight + 1
    }
    const view = el.closest('.scroll').getBoundingClientRect()
    const box = getSelection().getRangeAt(0).getBoundingClientRect()
    return box.top >= view.top && box.bottom <= view.bottom
  })
  assert(visible, 'recovered insertion point is visible')
  if (mode === 'compare') {
    const preview = page.locator('.paper.edit p').filter({ hasText: '第 175 站' })
    const box = await preview.evaluate((p) => {
      const view = p.closest('.scroll').getBoundingClientRect()
      const line = p.getBoundingClientRect()
      return [line.top - view.top, line.bottom - view.top, view.height]
    })
    console.log('preview', box)
    assert(box[0] >= -1 && box[1] <= box[2] + 1, 'restore preview at the same passage')
  }
  assert.equal(fs.readFileSync(file, 'utf8') === bytes(source), true)
  await page.keyboard.insertText('一起')
  await page.keyboard.press('Control+s')
  if (split) await page.waitForFunction(() => !document.querySelector('.saveDot'))
  else await page.locator('.filename[data-save-state=saved]').waitFor()
  const final = edited.slice(0, at) + '一起' + edited.slice(at + (live ? 0 : 2))
  assert.equal(fs.readFileSync(file, 'utf8') === bytes(final), true)
  assert.deepEqual(errors, [])
  console.log('PASS resume editing without an extra click', mode)
} finally {
  await second.quit()
}
