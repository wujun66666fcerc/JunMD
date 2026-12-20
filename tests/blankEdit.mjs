import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'blankEdit-'))
const file = (name, text) => {
  const f = path.join(dir, name + '.md')
  fs.writeFileSync(f, text)
  return f
}
const heading = file('短文', '# bug')
const { page, delay, quit, errors, shot } = await launch([heading], path.basename(dir) + '/data')
const active = page.locator('.pane.active')
const view = active.locator('.preview .scroll')
const paper = active.locator('.paper')
const open = async (f) => {
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    f,
  )
  await page.waitForFunction(
    (name) =>
      (
        document.querySelector('.pane.active .paneTab') ?? document.querySelector('.filename')
      )?.textContent.includes(name),
    path.basename(f),
  )
  await active.locator('.paper.read').waitFor()
}
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const finish = async () => {
  const r = await view.boundingBox()
  await page.mouse.dblclick(r.x + 14, r.y + 9)
  await active.locator('.paper.read').waitFor()
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
}
const settle = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
const verify = async (expected) => {
  await active.locator('.paper.live').waitFor()
  await settle()
  const result = await paper.evaluate((root) => {
    const s = getSelection()
    const n = s.focusNode
    const run = n?.parentElement?.closest('[data-run]')
    if (!run) return { missing: n?.nodeName }
    const before = document.createRange()
    before.selectNodeContents(run)
    before.setEnd(n, s.focusOffset)
    const at =
      Number(run.closest('section').dataset.from) +
      Number(run.dataset.run) +
      (run.classList.contains('stop') ? 0 : before.toString().length)
    const box = root.parentElement.getBoundingClientRect(),
      cursor = s.getRangeAt(0).getBoundingClientRect()
    return {
      at,
      focus: document.activeElement === root,
      collapsed: s.isCollapsed,
      visible: cursor.height > 0 && cursor.bottom > box.top && cursor.top < box.bottom,
    }
  })
  assert.deepEqual(result, { at: expected, focus: true, collapsed: true, visible: true })
}
try {
  await page.setViewportSize({ width: 1660, height: 760 })
  await active.locator('.paper.read h1').waitFor()
  await delay(180)
  const s = await view.boundingBox(),
    b = await paper.boundingBox(),
    h = await paper.locator('h1').boundingBox()
  const right = [s.x + s.width - 38, s.y + s.height - 84]
  const left = [s.x + 8, h.y + 10]
  const points = [
    right,
    left,
    [b.x + 55, h.y + 10],
    [h.x + 24, s.y + 9],
    [h.x + 110, h.y + 146],
    [h.x + 10, s.y + s.height - 12],
  ]
  for (const pt of points) {
    await page.mouse.click(...pt)
    assert.equal(await active.locator('.paper.read').count(), 1)
    await page.mouse.dblclick(...pt)
    await verify(5)
    assert.equal(await page.locator('.saveDot').count(), 0)
    await finish()
  }
  assert.equal(fs.readFileSync(heading, 'utf8'), '# bug')
  console.log(
    'PASS all four margins, inner padding, unused paper, single clicks, focused EOF and no phantom edits',
  )
  await page.mouse.dblclick(...right)
  await page.keyboard.insertText('修复')
  await finish()
  assert.equal(fs.readFileSync(heading, 'utf8'), '# bug修复')
  await page.mouse.dblclick(h.x + 1, h.y + 16)
  await verify(2)
  await finish()
  console.log(
    'PASS immediate typing appends to the last character, double click saves, real title click remains local',
  )
  const empty = file('空稿', '')
  await open(empty)
  await page.mouse.dblclick(...right)
  await verify(0)
  await page.keyboard.insertText('从头开始')
  await finish()
  assert.equal(fs.readFileSync(empty, 'utf8'), '从头开始')
  console.log('PASS empty document starts at zero')
  const raw = '# 开始\n\n' + '一段文字\n\n'.repeat(110) + '末尾🌱\n\n'
  const long = file('长文', raw.replaceAll('\n', '\r\n'))
  await open(long)
  await view.evaluate((el) => (el.scrollTop = 670))
  await settle()
  const before = await view.evaluate((el) => el.scrollTop)
  await page.mouse.click(...left)
  assert.equal(await view.evaluate((el) => el.scrollTop), before)
  await page.mouse.dblclick(...left)
  await verify(raw.length)
  assert((await view.evaluate((el) => el.scrollTop)) > before + 1000)
  await page.keyboard.insertText('续写')
  await finish()
  assert.equal(fs.readFileSync(long, 'utf8'), (raw + '续写').replaceAll('\n', '\r\n'))
  console.log('PASS visible caret after switching from mid-document, trailing blank lines and CRLF preserved')
  await view.evaluate((el) => (el.scrollTop = 0))
  await click('设置中心')
  await click('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await page.mouse.dblclick(...right)
  const writer = active.locator('.writer')
  await writer.waitFor()
  await settle()
  assert.deepEqual(
    await writer.evaluate((el) => [document.activeElement === el, el.selectionStart, el.selectionEnd]),
    [true, raw.length + 2, raw.length + 2],
  )
  for (const v of [view, active.locator('.sourceScroll')])
    assert(await v.evaluate((el) => el.scrollTop > 1000))
  await page.keyboard.insertText('结束')
  await finish()
  assert.equal(fs.readFileSync(long, 'utf8'), (raw + '续写结束').replaceAll('\n', '\r\n'))
  console.log('PASS comparison mode focuses source end, scrolls both sides and saves the append')
  await click('设置中心')
  await click('原位编辑')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  for (const [i, source] of [
    '标题\n===',
    '二级标题\n---',
    '~~~js\nconst a = 1\n~~~',
    '---',
    '$$x^2$$',
  ].entries()) {
    const f = file('结构' + i, source)
    await open(f)
    await page.mouse.dblclick(...right)
    await verify(source.length)
    assert(await page.evaluate(() => !!getSelection().anchorNode?.parentElement?.closest('.afterBlock')))
    await page.keyboard.press('Backspace')
    await settle()
    assert(!(await page.evaluate(() => !!getSelection().anchorNode?.parentElement?.closest('.afterBlock'))))
    assert.equal(await page.locator('.saveDot').count(), 0)
    await finish()
    assert.equal(fs.readFileSync(f, 'utf8'), source)
    await page.mouse.dblclick(...right)
    await page.keyboard.insertText('另起一段')
    await finish()
    assert.equal(fs.readFileSync(f, 'utf8').replaceAll('\r\n', '\n'), source + '\n\n另起一段')
  }
  console.log(
    'PASS setext headings, closed fences, thematic breaks and formulas keep their delimiters intact',
  )
  const md = '|一|二|\n|---|---|\n|甲|乙|'
  const table = file('末尾表格', md)
  await open(table)
  await page.mouse.dblclick(...right)
  await verify(md.length)
  await page.keyboard.insertText('表后')
  await finish()
  assert.equal(fs.readFileSync(table, 'utf8').replaceAll('\r\n', '\n'), md + '\n\n表后')
  console.log('PASS table-ending document appends outside the table')
  await click('左右分栏')
  await page.locator('.pane').nth(1).waitFor()
  const second = file('另一篇', '另一篇的正文')
  await open(second)
  const other = page.locator('.pane:not(.active)')
  const box = await other.locator('.preview .scroll').boundingBox()
  await page.mouse.dblclick(box.x + 12, box.y + 10)
  await verify(md.length + 4)
  assert.equal(await other.locator('.paper.read').count(), 1)
  await page.keyboard.insertText('补充')
  await finish()
  assert.equal(fs.readFileSync(second, 'utf8'), '另一篇的正文')
  assert.equal(fs.readFileSync(table, 'utf8').replaceAll('\r\n', '\n'), md + '\n\n表后补充')
  assert.deepEqual(errors, [])
  console.log('PASS inactive split becomes active and only the clicked document receives input')
} catch (e) {
  await shot('blank-failed')
  throw e
} finally {
  await quit()
}
