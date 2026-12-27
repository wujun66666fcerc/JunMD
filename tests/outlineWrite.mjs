import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'outline-write-'))
const file = path.join(dir, '多章笔记.md')
const source =
  '# 序\n\n先选中这几个字。\n\n' +
  Array.from({ length: 240 }, (_, i) => '## 记录' + i + '\n\n正在编辑的正文。').join('\n\n')
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(source))
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/work')
page.setDefaultTimeout(4300)
const frames = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frames()
}
const toggle = () => key('Control+Shift+1')
const compact = page.locator('.active .outline.transient')
const editor = page.locator('.active .paper.live')
const selection = () =>
  editor.evaluate((el) => {
    const s = getSelection()
    return [
      el === document.activeElement,
      s.toString(),
      s.anchorOffset > s.focusOffset,
      s.focusNode?.parentElement.closest('h2')?.textContent.replace(/^## /, ''),
    ]
  })
try {
  await page.setViewportSize({ width: 810, height: 680 })
  await page.waitForSelector('.paper.read h2')
  await page.getByRole('button', { name: '左右分栏', exact: true }).click()
  await key('Control+e')
  await editor
    .locator('p')
    .first()
    .evaluate((el) => {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      getSelection().setBaseAndExtent(text, 7, text, 1)
    })
  await frames()
  const saved = await selection()
  console.log('before', saved)
  assert.deepEqual(saved.slice(0, 3), [true, '选中这几个字', true])
  await toggle()
  await key('End')
  if (process.argv.includes('--shots')) await shot('outline-end')
  assert.equal(await compact.locator('button:focus').innerText(), '记录239')
  await key('Escape')
  assert.deepEqual(await selection(), saved, 'live selection restored')
  await toggle()
  await key('End')
  await key('ArrowUp')
  await key('Enter')
  console.log('after jump', await selection())
  assert.equal(await compact.count(), 0)
  assert.deepEqual(
    (await selection()).slice(0, 4),
    [true, '', false, '记录238'],
    'ready to type in selected heading',
  )
  await page.keyboard.insertText('补')
  await key('Control+s')
  await page.waitForSelector('.active .paneTab[data-save-state="saved"]')
  assert(fs.readFileSync(file).equals(bytes(source.replace('记录238', '补记录238'))))
  await key('Control+z')
  await key('Control+s')
  await page.waitForSelector('.active .paneTab[data-save-state="saved"]')
  assert(fs.readFileSync(file).equals(bytes(source)))
  assert.deepEqual(errors, [])
  console.log('PASS outline dismissal restores live selection and keyboard jump resumes editing in heading')
} finally {
  await quit()
}
