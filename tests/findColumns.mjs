import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'find-columns-'))
const file = path.join(dir, '对照查找.md')
const profile = path.join(dir, 'data')
const body = [
  '这是画卷里的第一处红梅。',
  '[页](相册/红梅)',
  '~~~text\n\t\t红梅\n~~~',
  '溪流绕山，前路悠长。\n\n'.repeat(52),
  '~~~text\n\t红梅\n~~~',
].join('\n\n')
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(body))
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: true, theme: 'light' } }),
)
const { page, quit, errors, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const find = page.locator('.find')
const query = find.getByRole('textbox', { name: '查找当前文档' })
const count = (n) => find.locator('small').getByText(n, { exact: true }).waitFor()
const saved = () => page.locator('.filename[data-save-state=saved]').waitFor()

async function check(word, hidden = false) {
  const { columns, width, focus } = await page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const panel = document.querySelector('.find').getBoundingClientRect()
    const columns = []
    for (const name of ['source-match', 'find-current']) {
      const r = CSS.highlights.get(name)?.values().next().value
      if (!r) continue
      const t = new Range()
      t.setStart(r.startContainer, r.startOffset)
      t.setEnd(r.endContainer, r.endOffset)
      const view = r.startContainer.parentElement.closest('.scroller')
      const box = view.getBoundingClientRect()
      const rect = t.getClientRects()[0]
      const covered =
        rect.right > panel.left &&
        rect.left < panel.right &&
        rect.top < panel.bottom &&
        rect.bottom > panel.top
      const visible =
        rect.top >= box.top && rect.bottom <= box.bottom && rect.right > box.left && rect.left < box.right
      columns.push({
        name,
        text: t.toString(),
        covered,
        visible,
        top: view.scrollTop,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
      })
    }
    return { columns, width: innerWidth, focus: document.activeElement.matches('.find input') }
  })
  assert(focus)
  assert.equal(columns.length, hidden ? 1 : 2)
  assert.equal(columns[0].name, 'source-match')
  for (const c of columns) {
    assert.equal(c.text, word)
    assert(c.visible && !c.covered, JSON.stringify(c))
  }
  if (word.startsWith('\t')) {
    // A registered highlight alone need not colour the WebView's tab box.
    const png = PNG.sync.read(await page.screenshot())
    const scale = png.width / width
    for (const c of columns) {
      const at = (Math.floor(c.y * scale) * png.width + Math.floor(c.x * scale)) * 4
      const [r, g, b] = png.data.subarray(at, at + 3)
      assert(r > g && g > b + 45, c.name + ' missing tab colour ' + [r, g, b])
    }
  }
  return columns
}
try {
  await page.emulateMedia({ forcedColors: 'none' })
  await page.setViewportSize({ width: 760, height: 500 })
  await page.locator('.paper.read').waitFor()
  await key('Control+e')
  await page.locator('.sourceScroll').waitFor()
  await key('Control+h')
  if (!process.argv.includes('--tabs')) {
    await query.fill('红梅')
    await count('1/4')
    const initial = await check('红梅')
    if (process.argv.includes('--shots')) await shot('find-columns-first')
    await key('Enter')
    await count('2/4')
    await check('红梅', true)
    assert.equal(
      await page.locator('.scroll').evaluate((v) => v.scrollTop),
      initial[1].top,
      'hidden URL already in view',
    )
    await key('Enter')
    await count('3/4')
    await check('红梅')
    await key('Enter')
    await count('4/4')
    await check('红梅')
    await key('Enter')
    await count('1/4')
    await check('红梅')
  }
  await find.getByRole('button', { name: '正则表达式' }).click()
  await query.fill('\\t')
  await count('1/3')
  await check('\t')
  await key('Shift+Enter')
  await count('3/3')
  await check('\t')
  await page.setViewportSize({ width: 1140, height: 650 })
  await check('\t')
  const preview = page.locator('.scroll.scroller')
  const before = await preview.evaluate((v) => v.scrollTop)
  await page.locator('.sourceScroll').evaluate((v) => {
    v.scrollTop -= 200
  })
  await page.waitForFunction((top) => document.querySelector('.scroll.scroller').scrollTop < top - 20, before)
  await key('Enter')
  await count('1/3')
  await check('\t')
  await query.fill('\\t{2}')
  await count('1/1')
  await check('\t\t')
  if (process.argv.includes('--shots')) await shot('find-columns-tabs')
  await find.getByRole('textbox', { name: '替换为' }).fill('  ')
  await key('Enter')
  await count('0/0')
  await key('Escape')
  await find.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.findTab').count(), 0)
  assert(
    await page
      .locator('.sheet .scroller')
      .evaluateAll((vs) => vs.every((v) => !v.style.getPropertyValue('--find-gap'))),
  )
  await key('Control+s')
  await saved()
  assert(fs.readFileSync(file).equals(bytes(body.replace('\t\t', '  '))))
  await key('Control+z')
  await key('Control+s')
  await saved()
  assert(fs.readFileSync(file).equals(bytes(body)))
  assert.deepEqual(errors, [])
  console.log('PASS both columns, hidden destination, visible tabs, resize, replace, undo and BOM/CRLF')
} finally {
  await quit()
}
