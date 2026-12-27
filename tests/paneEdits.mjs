import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'pane-edits-'))
const file = path.join(dir, '分栏校对.md')
const focus = '核对这里'
const original = Array.from({ length: 120 }, (_, i) => i + ' 顺序检验 ' + (i === 60 ? focus : '重读')).join(
  '\n\n',
)
const prefix = Array.from({ length: 25 }, (_, i) => '补第' + i + '段\n\n').join('')
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(original))
const { page, quit, errors } = await launch([file], path.basename(dir) + '/work')
const key = (k) => page.keyboard.press(k)
const [left, right] = [0, 1].map((i) => page.locator('.pane').nth(i))
const tab = (pane) => pane.locator('.paneTab').click()
const writer = left.locator('.writer')
const rightInput = right.locator('.writer')
const live = process.argv.includes('--live')
const read = process.argv.includes('--read')
const target = left.locator('.paper p').filter({ hasText: focus })
const frames = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const top = () => target.evaluate((el) => el.getBoundingClientRect().top)
const offsets = (text) => [text.indexOf(focus), text.indexOf(focus) + focus.length, 'backward']
const saved = async (text) => {
  await key('Control+s')
  await page.waitForFunction(() => !document.querySelector('.saveDot'))
  assert(fs.readFileSync(file).equals(bytes(text)), 'exact target, UTF-8 BOM and CRLF')
}
let start
async function check(text) {
  await frames()
  assert(await rightInput.evaluate((el) => document.activeElement === el), 'other view must not take focus')
  assert.equal(await rightInput.inputValue(), text)
  if (live || read) {
    const y = await top()
    console.log('opposite pane Y', start, y)
    assert(Math.abs(y - start) < 2)
  } else {
    const selected = await writer.evaluate((el) => [
      el.selectionStart,
      el.selectionEnd,
      el.selectionDirection,
    ])
    assert.deepEqual(selected, offsets(text))
  }
}
try {
  await page.setViewportSize({ width: 1400, height: 850 })
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await tab(left)
  // Exercise the first frame deterministically. In the original race a
  // Ctrl+E restore won after the user had already scrolled and selected.
  if (live)
    await left.evaluate((host, word) => {
      const watch = new MutationObserver(() => {
        const root = host.querySelector('.paper.live')
        const p = root && [...root.querySelectorAll('p')].find((n) => n.textContent.includes(word))
        if (!p) return
        watch.disconnect()
        p.scrollIntoView({ block: 'center' })
        const n = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
        const at = n.data.indexOf(word)
        getSelection().setBaseAndExtent(n, at + word.length, n, at)
        host.dataset.firstY = String(p.getBoundingClientRect().top)
      })
      watch.observe(host, { childList: true, subtree: true, attributes: true })
    }, focus)
  if (!read) await key(live ? 'Control+e' : 'Control+/')
  if (!read && !live) {
    await writer.focus()
    await writer.evaluate((e, selection) => e.setSelectionRange(...selection), offsets(original))
  } else {
    if (read) await target.evaluate((p) => p.scrollIntoView({ block: 'center' }))
    await frames()
    start = await top()
    assert(start > 0 && start < page.viewportSize().height)
    if (live) assert(Math.abs(start - Number(await left.getAttribute('data-first-y'))) < 2)
  }
  await frames()
  await tab(right)
  await key('Control+/')
  await rightInput.focus()
  await key('Control+Home')
  await check(original)
  await page.keyboard.insertText(prefix)
  await check(prefix + original)
  await key('Control+z')
  await check(original)
  await key('Control+y')
  await check(prefix + original)
  if (!read) {
    await tab(left)
    await key('Control+f')
    await left.locator('.find input').first().waitFor()
    await key('Escape')
    await frames()
    if (live) {
      assert.deepEqual(
        await page.evaluate(() => {
          const s = document.getSelection()
          return [s.toString(), s.anchorOffset > s.focusOffset]
        }),
        [focus, true],
      )
    } else
      assert.deepEqual(
        await writer.evaluate((e) => [e.selectionStart, e.selectionEnd, e.selectionDirection]),
        offsets(prefix + original),
      )
    await page.keyboard.insertText('已核对')
    await saved(prefix + original.replace(focus, '已核对'))
    await key('Control+z')
  }
  await saved(prefix + original)
  assert.deepEqual(errors, [])
  console.log(
    'PASS changes in another view, reverse selection, independent scroll, undo and saved bytes',
    read ? 'read' : live ? 'live' : 'raw',
  )
} finally {
  await quit()
}
