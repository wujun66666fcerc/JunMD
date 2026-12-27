import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'long-drop-')),
  file = path.join(dir, '途经.md'),
  profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: true } }),
)
const pic = '![图片|90](a.png)',
  eq = '$a+b$'
const prefix = '骑行路线 A21，'.repeat(2000).slice(0, 10238)
const original = prefix + '甲乙丙丁戊。\n再看' + pic + '，复核' + eq + '。\n下一句。'.repeat(60)
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(original))
fs.writeFileSync(path.join(dir, 'a.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const { page, errors, quit, delay, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
async function to(at, move) {
  return page.locator('.mirror').evaluate(
    (el, [at, move]) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let n = walker.nextNode()
      while (n && n.length <= at) {
        at -= n.length
        n = walker.nextNode()
      }
      const range = new Range()
      range.setStart(n, at)
      range.setEnd(n, at + 1)
      const view = el.closest('.scroller'),
        box = view.getBoundingClientRect()
      if (move) view.scrollTop += range.getBoundingClientRect().top - box.top - box.height * 0.36
      const r = range.getBoundingClientRect()
      return { x: r.left + 1, y: r.top + r.height / 2 }
    },
    [at, move],
  )
}
async function check(expected) {
  await delay(120)
  const current = await writer.inputValue()
  if (current !== expected)
    console.log(
      'differing offsets',
      current.indexOf(pic),
      current.indexOf(eq),
      expected.indexOf(pic),
      expected.indexOf(eq),
    )
  assert(current === expected, 'the moved item landed at the wrong source offset')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert(fs.readFileSync(file, 'utf8') === bytes(expected))
}
try {
  await page.waitForSelector('.paper.read .photo img')
  await page.setViewportSize({ width: 1180, height: 726 })
  await key('Control+e')
  await writer.waitFor()
  await delay(240)
  for (const [i, token, sel] of [
    [2, pic, '.photo img'],
    [3, eq, '.inlineFormula'],
    [1, pic, '.photo img'],
  ]) {
    const at = prefix.length + i
    await to(at, true)
    await delay(160)
    const end = await to(at, false)
    const media = page.locator(sel).first()
    const obj = await media.boundingBox()
    assert(obj && obj.y > 50 && obj.y + obj.height < 726, JSON.stringify(obj))
    await page.mouse.move(obj.x + obj.width / 2, obj.y + obj.height / 2)
    await page.mouse.down()
    try {
      await page.mouse.move(end.x, end.y, { steps: 10 })
      await delay(60)
      const bar = await page.locator('.dropLine').boundingBox()
      console.log('drag', at, Math.round(end.x), Math.round(bar?.x), Math.round(end.y), Math.round(bar?.y))
      if (process.argv.includes('--shots')) await shot('long-drag-' + i)
      assert(bar && Math.abs(bar.x - end.x) < 5)
    } finally {
      await page.mouse.up()
    }
    await check(original.slice(0, at) + token + original.slice(at).replace(token, ''))
    await writer.focus()
    await key('Control+z')
    await check(original)
  }
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
