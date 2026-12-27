import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'task-select-'))
const file = path.join(dir, '明日出行.md')
const source =
  '## 出行前\n\n清单上的物件请先拿好\n\n请逐项核对\n\n[ ] 记录路线\n\n- [ ] 带水\n- [X] 带上钥匙\n\n> - [ ] 准备车票\n\n路线安排'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(source))
const compare = process.argv.includes('--compare')
const { page, errors, shot, quit } = await launch([file], path.basename(dir) + '/profile')
const press = (k) => page.keyboard.press(k)
const paper = page.locator('.paper.edit')
const boxes = paper.locator('input[type=checkbox]')
const writer = page.locator('.writer')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const selection = () =>
  page.evaluate(() => {
    const s = getSelection()
    return [s.toString(), s.anchorOffset, s.focusOffset]
  })
const sourceSelection = () =>
  writer.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection])

// Drag with the mouse. WebView can keep the range when the next click
// reaches an input even though its native check mark changes on screen.
async function drag() {
  const [a, b] = await paper
    .locator('p')
    .first()
    .evaluate((el) => {
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      return [7, 1].map((i) => {
        const r = document.createRange()
        r.setStart(node, i)
        r.setEnd(node, i + 1)
        const box = r.getBoundingClientRect()
        return { x: box.x + 1, y: box.y + box.height / 2 }
      })
    })
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await page.mouse.up()
  await frame()
}
async function verify(box, checked, expected) {
  await frame()
  assert.equal(await box.isChecked(), checked)
  if (compare) assert.equal(await writer.inputValue(), expected)
  await press('Control+s')
  await page.locator('.filename[data-save-state="saved"]').waitFor()
  assert(fs.readFileSync(file).equals(bytes(expected)), 'task state on disk differs from its check mark')
}
try {
  await page.locator('.paper.read p').first().waitFor()
  if (compare) {
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    await click('设置中心')
    await click('源码对照模式')
    await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  }
  await press('Control+e')
  await boxes.first().waitFor()
  assert.equal(await boxes.count(), 4)
  for (const [i, item] of ['[ ] 记录路线', '[ ] 带水', '[X] 带上钥匙', '[ ] 准备车票'].entries()) {
    const box = boxes.nth(i)
    const check = item[1] === ' '
    const next = source.replace(item, (check ? '[x]' : '[ ]') + item.slice(3))
    if (compare) await writer.evaluate((el) => el.setSelectionRange(1, 4, 'backward'))
    await drag()
    const before = await selection()
    assert.deepEqual(before, ['单上的物件请', 7, 1])
    if (compare) assert.deepEqual(await sourceSelection(), [1, 4, 'backward'])
    if (i === 0 && process.argv.includes('--shots')) await shot('tasks-before' + (compare ? '-compare' : ''))
    assert(
      await box.evaluate((el) => {
        const b = el.getBoundingClientRect()
        return [b.left + 1, b.right - 1].every((x) => document.elementFromPoint(x, b.y + b.height / 2) === el)
      }),
      'the pane divider clips the checkbox',
    )
    await box.click()
    await verify(box, check, next)
    if (compare) assert.deepEqual(await sourceSelection(), [1, 4, 'backward'])
    if (i === 1 && process.argv.includes('--shots')) await shot('tasks-after' + (compare ? '-compare' : ''))
    await press('Control+z')
    await verify(box, !check, source)
    if (compare) assert.deepEqual(await sourceSelection(), [1, 4, 'backward'])
    else assert.deepEqual(await selection(), before)
    await press('Control+y')
    await verify(box, check, next)
    await press('Control+z')
    await verify(box, !check, source)
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS task clicks after reverse selection, hit targets, exact saved bytes, undo and redo',
    compare ? 'comparison' : 'live',
  )
} finally {
  await quit()
}
