import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'source-lines-'))
const file = path.join(dir, '沿河散步.md')
const profile = path.join(dir, 'profile')
const compare = process.argv.includes('--compare')
const count = process.argv.includes('--large') ? 8000 : 140
const rows = Array.from({ length: count }, (_, i) => '第 ' + i + ' 站，沿河散步。')
const intro = [
  '',
  '',
  '# 清晨散步',
  '',
  '',
  '沿河走 20 分钟。',
  ' ',
  '\t',
  '',
  '## 途经',
  '',
  '石桥，起点。',
  '',
  '',
  '老街。',
]
const text = intro.join('\n') + '\n\n' + rows.join('\n\n')
let breaks = 0
const bytes = '\ufeff' + text.replaceAll('\n', () => (breaks++ % 3 ? '\r\n' : '\n'))
fs.writeFileSync(file, bytes)
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: compare } }),
)
const { page, quit, delay, errors, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const input = page.locator('.writer')
const frame = () =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
const state = () =>
  input.evaluate((el) => {
    const view = el.closest('.sourceScroll'),
      sheet = el.parentElement
    const line = getComputedStyle(sheet, '::before')
    const top = parseFloat(line.top)
    const height = parseFloat(line.height)
    const y = top + sheet.getBoundingClientRect().top - view.getBoundingClientRect().top
    return {
      range: [el.selectionStart, el.selectionEnd, el.selectionDirection],
      scroll: view.scrollTop,
      top,
      height,
      visible: height > 0 && y >= -1 && y + height <= view.clientHeight + 1,
    }
  })
try {
  await page.waitForSelector('.paper.read')
  if (compare) await key('Control+e')
  else await page.getByRole('button', { name: '源码', exact: true }).first().click()
  await input.waitFor()
  await page.setViewportSize({ width: 1110, height: 710 })
  await input.focus()
  await delay(375)
  await key('Control+End')
  await frame()
  assert((await state()).visible, 'Ctrl+End clipped the active source row')
  let maxError = 0
  for (let i = 0; i < intro.length; i++) {
    await key(i ? 'ArrowDown' : 'Control+Home')
    await frame()
    const s = await state()
    assert.equal(text.slice(0, s.range[0]).split('\n').length - 1, i)
    maxError = Math.max(maxError, Math.abs(s.top - i * s.height))
    assert(s.visible && maxError < 1, 'source row highlight stuck at line ' + i + ' ' + JSON.stringify(s))
    if (i === 4 && process.argv.includes('--shots')) await shot('source-blank-line')
  }
  console.log('PASS source caret through blank rows, max error', maxError)
  const cd = await page.context().newCDPSession(page)
  const ime = async (text) => {
    await cd.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await frame()
  }
  const tail = text.indexOf(rows.at(-4))
  for (const at of [tail, 0]) {
    await key('Control+End')
    await input.evaluate((el, at) => {
      el.setSelectionRange(at, el.value.length, at ? 'backward' : 'forward')
      const view = el.closest('.sourceScroll')
      view.scrollTop = view.scrollHeight
    }, at)
    await delay(100)
    const before = await state()
    assert(before.scroll > 0 && before.visible)
    await ime('han')
    const during = await state()
    assert.equal((await input.inputValue()) === text.slice(0, at) + 'han', true)
    assert(during.visible, 'show candidate during partial and whole document replacement')
    if (at)
      assert(Math.abs(before.scroll - during.scroll) < 1, 'do not clamp scroll for a provisional replacement')
    await ime('')
    const after = await state()
    assert.deepEqual(after.range, before.range)
    assert(Math.abs(before.scroll - after.scroll) < 1, 'cancel should restore the source viewport')
    assert.equal((await input.inputValue()) === text, true)
    if (at) {
      await ime('hang')
      await cd.send('Input.insertText', { text: '杭' })
      assert.equal((await input.inputValue()) === text.slice(0, at) + '杭', true)
      await key('Control+z')
      await frame()
      assert.deepEqual((await state()).range, before.range)
      assert.equal((await input.inputValue()) === text, true)
    }
  }
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert.equal(fs.readFileSync(file, 'utf8') === bytes, true)
  assert.deepEqual(errors, [])
  console.log('PASS source IME replacement, cancel, select all, undo and exact mixed bytes', count, compare)
} finally {
  await quit()
}
