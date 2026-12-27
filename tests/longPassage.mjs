import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'long-passage-'))
const profile = path.join(dir, 'profile'),
  file = path.join(dir, '同一段.md')
const live = process.argv.includes('--live')
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: !live } }),
)
const word = '交界处读写'
const text =
  '出行 A13 桥东路，红梅初开。'.repeat(1600).slice(0, 20478) +
  word +
  ' 甲🌙乙 👩🏽‍🔬 é 12 甲，'.repeat(450) +
  '最后一站。'
const wrap = (part) => '[' + part + '](https://example.org/' + 'a'.repeat(780) + ')'
const source = text.slice(0, 8038) + wrap(text.slice(8038, 8101)) + text.slice(8101)
const body = source + '\n\n下一段。\n'
fs.writeFileSync(file, body)
const { page, delay, quit, errors, shot } = await launch([file], path.relative(root, profile))
const out = '.paper p',
  src = '.mirror'
const at = text.indexOf(word)
const rawPosition = (index) => (index >= 8101 ? index + source.length - text.length : index)
const writer = page.locator('.writer')
const key = async (shortcut) => {
  await page.keyboard.press(shortcut)
  await delay(100)
}
const sample = async (target, index = at, move = false) =>
  page.evaluate(
    ({ target, index, move, word }) => {
      const el = document.querySelector(target)
      if (el.closest('.paper.live')) index = el.textContent.indexOf(word)
      const view = el.closest('.scroller')
      const box = view.getBoundingClientRect()
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node = walk.nextNode()
      while (node && node.length <= index) {
        index -= node.length
        node = walk.nextNode()
      }
      const range = new Range()
      range.setStart(node, index)
      range.setEnd(node, index + 1)
      const rect = () => range.getBoundingClientRect()
      if (move) view.scrollTop += rect().top - box.top - box.height * 0.33
      const r = rect()
      const top = Math.round(r.top - box.top)
      return {
        top,
        x: r.left + 3,
        y: r.top + r.height / 2,
        inView: top > 0 && top < box.height,
        char: range.toString(),
      }
    },
    { target, move, index: target === src ? rawPosition(index) : index, word },
  )
const start = async (target, index = at) => {
  await sample(target, index, true)
  await delay(110)
  return sample(target, index)
}
const verify = async (label, ...targets) => {
  await delay(125)
  for (const target of targets) {
    const data = await sample(target)
    console.log(label, target, data.top, data.char)
    assert.equal(data.char, word[0])
    if (!data.inView && process.argv.includes('--shots')) await shot('lost-' + label.replaceAll(' ', '-'))
    assert(data.inView, label + ' lost a visible character in ' + target)
  }
}
const pair = async (target, index) => {
  await start(target, index)
  const a = await sample(src, index),
    b = await sample(out, index)
  assert.equal(a.char, b.char)
  console.log('scroll', index, target, a.top, b.top)
  assert(Math.abs(a.top - b.top) < 70, 'lost a reading line within the same paragraph')
}
async function resize(by, cancel = false) {
  const divider = page.locator('.editDivider')
  const bar = await divider.boundingBox()
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2)
  await page.mouse.down()
  try {
    await page.mouse.move(bar.x + bar.width / 2 + by, bar.y + bar.height / 2, { steps: 9 })
    if (cancel) await key('Escape')
  } finally {
    await page.mouse.up()
  }
  await verify('resize ' + by, src, out)
  if (cancel) assert(Math.abs((await divider.boundingBox()).x - bar.x) < 2)
}
try {
  await page.waitForSelector('.paper.read p')
  await page.setViewportSize({ width: 1370, height: 750 })
  await delay(140)
  await key('Control+e')
  if (!live) {
    await writer.waitFor()
    assert.equal(await writer.evaluate((el) => el.selectionStart), 0, 'initial insertion point')
    for (const i of [2953, 12243, 24425, at]) {
      await pair(src, i)
      await pair(out, i + 385)
    }
    await pair(src, at)
    await resize(232)
    await pair(src, at)
    await resize(-442)
    await pair(out, at + 385)
    await pair(out, at)
    await resize(228, true)
    await resize(228)
    await page.setViewportSize({ width: 1030, height: 670 })
    await verify('window', src, out)
    if (process.argv.includes('--shots')) await shot('long-reflow')
    // Replace a long prefix and undo before scrolling again. Stale text
    // nodes would no longer have rectangles or the right source offsets.
    await writer.evaluate((el) => {
      el.focus()
      el.setSelectionRange(0, 8000)
    })
    await page.keyboard.insertText('短句')
    await key('Control+z')
    assert((await writer.inputValue()) === body)
    await pair(src, at)
    await pair(out, 2981)
  }
  await key('Control+e')
  await page.waitForSelector('.paper.read p')
  await start(out)
  await key('Control+e')
  const editing = live ? [out] : [src, out]
  await verify('edit in', ...editing)
  await start(live ? out : src)
  await key('Control+e')
  await verify('edit out', out)
  await start(out)
  await key('Control+/')
  await verify('source in', src)
  await start(src)
  await key('Control+/')
  await verify('source out', out)
  const pos = await start(out)
  await page.mouse.dblclick(pos.x, pos.y)
  await (live ? page.locator('.paper.live') : writer).waitFor()
  await verify('double click', ...editing)
  const caret = live
    ? await page
        .locator('.paper.live p')
        .first()
        .evaluate((el) => {
          const sel = getSelection()
          const range = new Range()
          range.selectNodeContents(el)
          range.setEnd(sel.focusNode, sel.focusOffset)
          return range.toString().length
        })
    : await writer.evaluate((el) => el.selectionStart)
  assert.equal(caret, source.indexOf(word))
  await page.keyboard.insertText('新')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert(fs.readFileSync(file, 'utf8') === body.replace(word, '新' + word))
  await key('Control+z')
  await key('Control+e')
  await verify('back after double click', out)
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert(fs.readFileSync(file, 'utf8') === body)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
