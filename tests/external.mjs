import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'external-'))
const file = path.join(dir, '同步.md')
const disk = () => fs.readFileSync(file, 'utf8')
const replace = (text) => {
  fs.writeFileSync(file + '.tmp', text)
  fs.renameSync(file + '.tmp', file)
}
fs.writeFileSync(file, '甲方')
const { page, delay, errors, quit, shot, ctx } = await launch([file], path.basename(dir) + '/data')
const press = (k) => page.keyboard.press(k)
const saved = () => page.waitForSelector('.filename[data-save-state="saved"]')
const writer = page.locator('.writer')
const paragraph = page.locator('.paper p').first()
try {
  await paragraph.waitFor()
  const start = performance.now()
  fs.writeFileSync(file, '乙方')
  await page.getByText('乙方', { exact: true }).waitFor()
  console.log(
    'PASS same-size external write visible without a focus event, ms',
    Math.round(performance.now() - start),
  )
  const long = Array.from({ length: 85 }, (_, i) => '第' + i + '段').join('\n\n')
  replace(long)
  const anchor = page.getByText('第42段', { exact: true })
  await anchor.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(150)
  const top = (await anchor.boundingBox()).y
  replace('新增一段\n\n' + long)
  await page.getByText('新增一段', { exact: true }).waitFor()
  await delay(160)
  const drift = Math.abs((await anchor.boundingBox()).y - top)
  assert(drift < 2, 'reading position drift: ' + drift)
  replace('乙方')
  await page.getByText('乙方', { exact: true }).waitFor()
  fs.truncateSync(file)
  await delay(700)
  assert.equal(await paragraph.textContent(), '乙方')
  console.log('PASS transient truncation and reading position after prepend, px', drift)
  await page.getByRole('button', { name: '左右分栏', exact: true }).click()
  await page.locator('.pane .paper').nth(1).waitFor()
  fs.unlinkSync(file)
  await delay(1150)
  assert.deepEqual(await page.locator('.paper p').allTextContents(), ['乙方', '乙方'])
  const updated = '\ufeff引言\r\n\r\n新内容\n末尾'
  replace(updated)
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.paper')].filter((el) => el.textContent.includes('新内容')).length === 2,
  )
  await shot('external-split')
  assert.equal(await page.locator('.problem,.saveDot').count(), 0)
  await press('Control+w')
  await page.waitForFunction(() => document.querySelectorAll('.paper').length === 1)
  console.log('PASS both panes retain the last good text across deletion and replacement')

  await press('Control+/')
  await writer.focus()
  await writer.evaluate((n) => n.setSelectionRange(4, 7))
  replace('\ufeff前言\r\n\r\n' + updated.slice(1))
  await page.waitForFunction(() => document.querySelector('.writer').value.startsWith('前言'))
  assert.deepEqual(
    await writer.evaluate((n) => [document.activeElement === n, n.selectionStart, n.selectionEnd]),
    [true, 8, 11],
  )
  await page.keyboard.insertText('改稿')
  await press('Control+s')
  await saved()
  const mine = '\ufeff前言\r\n\r\n引言\r\n\r\n改稿\n末尾'
  assert.equal(disk(), mine)
  await delay(1050)
  await press('Control+z')
  assert.equal(await writer.inputValue(), '前言\n\n引言\n\n新内容\n末尾')
  await press('Control+y')
  assert.equal(await writer.inputValue(), '前言\n\n引言\n\n改稿\n末尾')
  console.log('PASS selection follows inserted text, own save retains undo and mixed line endings')
  await press('Control+/')
  await paragraph.dblclick()
  await press('End')
  // Hold a real refresh in flight across a local edit. The response must
  // not replace typing, and undoing back to clean should resume refresh.
  await page.evaluate(() => {
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'refresh') return post(m)
      chrome.webview.postMessage = post
      window.resumeCheck = () => post(m)
    }
  })
  await page.waitForFunction(() => !!window.resumeCheck)
  replace('新' + mine.slice(1))
  await delay(200)
  await page.keyboard.insertText('暂')
  await page.evaluate(() => window.resumeCheck())
  await delay(300)
  assert.equal(await paragraph.textContent(), '前言暂')
  await press('Control+z')
  await page.waitForFunction(() => document.querySelector('.live p').textContent.includes('新前言'))
  await page.keyboard.insertText('补')
  assert.equal(await paragraph.textContent(), '新前言补')
  await press('Control+s')
  await saved()
  assert.equal(disk(), '新前言补\r\n\r\n引言\r\n\r\n改稿\n末尾')
  const session = await ctx.newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  replace('磁盘稿')
  await delay(1100)
  assert.match(await paragraph.textContent(), /新前言补/)
  await session.send('Input.insertText', { text: '你' })
  await delay(1100)
  assert.equal(await paragraph.textContent(), '新前言补你')
  await press('Control+s')
  await page.locator('.problem').waitFor()
  assert.equal(disk(), '磁盘稿')
  assert.equal(await paragraph.textContent(), '新前言补你')
  assert.deepEqual(errors, [])
  console.log('PASS live caret, changed encoding, IME, unsaved conflict and disk safety')
} finally {
  await quit()
}
