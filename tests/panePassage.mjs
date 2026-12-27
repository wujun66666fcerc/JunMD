import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'pane-passage-')),
  profile = path.join(dir, 'data')
const file = path.join(dir, '长段增补.md'),
  word = '对照位置'
const source =
  '山水海天之旅。这是第一段内容。'.repeat(147) +
  '[关于](https://example.org/' +
  's'.repeat(320) +
  ')，' +
  '走到城郊。'.repeat(433) +
  word +
  '秋日夜晚。'.repeat(740)
fs.writeFileSync(file, source)
const mode = process.argv[2]?.replace(/^--/, '') ?? 'read'
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: mode === 'compare' } }),
)
const { page, delay, quit, errors } = await launch([file], path.relative(root, profile))
const [left, right] = [0, 1].map((i) => page.locator('.pane').nth(i))
const key = (k) => page.keyboard.press(k)
const probe = (move = false, sel = mode === 'raw' ? '.mirror' : '.paper p') =>
  left
    .locator(sel)
    .first()
    .evaluate(
      (el, { move, word }) => {
        const view = el.closest('.scroller'),
          box = view.getBoundingClientRect()
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let n = w.nextNode(),
          at = el.textContent.indexOf(word)
        if (at < 0) throw Error('missing word')
        while (n && at >= n.length) {
          at -= n.length
          n = w.nextNode()
        }
        const r = new Range()
        r.setStart(n, at)
        r.setEnd(n, at + 1)
        if (move) view.scrollTop += r.getBoundingClientRect().top - box.top - box.height * 0.33
        return Math.round(r.getBoundingClientRect().top - box.top)
      },
      { move, word },
    )
try {
  await page.setViewportSize({ width: 1850, height: 810 })
  await page.waitForSelector('.paper.read p')
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await left.locator('.paneTab').click()
  if (mode !== 'read') await key(mode === 'raw' ? 'Control+/' : 'Control+e')
  await (mode === 'raw' ? left.locator('.writer') : left.locator('.paper p')).first().waitFor()
  await delay(120)
  await probe(true)
  await delay(120)
  const start = await probe()
  await right.locator('.paneTab').click()
  await key('Control+/')
  await right.locator('.writer').focus()
  await key('Control+Home')
  await delay(90)
  const history = [await probe()]
  const compared = []
  await page.keyboard.insertText('另起一节。'.repeat(124))
  for (const k of ['', 'Control+z', 'Control+y']) {
    if (k) await key(k)
    await delay(110)
    history.push(await probe())
    if (mode === 'compare') compared.push(await probe(false, '.mirror'))
  }
  console.log('paragraph', mode, start, history, compared)
  assert(history.every((y) => Math.abs(y - start) < 48))
  assert(compared.every((y) => Math.abs(y - start) < 75))
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
