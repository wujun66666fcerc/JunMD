import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'sections-'))
const file = path.join(dir, '沿河行走.md')
const count = Number(process.argv.find((v) => /^\d+$/.test(v))) || 800
assert(count >= 10)
const notes = process.argv.includes('--notes')
const shared = process.argv.includes('--shared')
const kinds = ['plain', 'link', 'soft', 'bold', 'ref']
const words = '沿河边的步道，穿过小树林，能看到两处小桥。'
const topic = (n) => '第' + n + '站，'
const link = '[看水鸟](#白鹭)'
const extra = [words, link + '也是这里的乐趣。', '\n' + words, '**树上**也有许多鸟。', '步行[说明][引路]']
const source =
  Array.from(
    { length: count },
    (_, n) =>
      (n % 60 === 0 ? '## 小路' + n + '\n\n' : '') +
      topic(n) +
      words +
      extra[n % 5] +
      (notes && n === 0 ? '特记[^甲]。' : ''),
  ).join('\n\n') +
  '\n\n## 白鹭\n\n[引路]: https://example.org/walk\n' +
  (notes ? '\n[^甲]: 这段只有一条脚注。\n' : '')
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(source))
const { page, quit, errors, delay } = await launch([file], path.relative(root, path.join(dir, 'profile')))
const key = (k) => page.keyboard.press(k)
const t = () => performance.now()
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const live = page.locator('.paper.live')
const mid = Math.floor(count / 10) * 5
const read = page.locator('.pane').first().locator('.paper.read')
const peer = page.locator('.pane').nth(1).locator('.paper.read')
async function save() {
  await key('Control+s')
  await page.waitForSelector(':is(.filename,.paneTab)[data-save-state="saved"]')
  return fs.readFileSync(file)
}
try {
  await read.locator('p').first().waitFor()
  if (shared) {
    await page.setViewportSize({ width: 1940, height: 936 })
    await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
    await peer
      .locator('p')
      .nth(mid)
      .evaluate((p) => p.scrollIntoView({ block: 'center' }))
    await page.locator('.paneTab').first().click()
  }
  const cdp = await page.context().newCDPSession(page)
  await frame()
  const now = t()
  await key('Control+e')
  await live.waitFor()
  await frame()
  console.log('edit', count, notes, Math.round(t() - now))
  await delay(200)
  await live.evaluate((el) =>
    el.addEventListener(
      'beforeinput',
      () => {
        const begin = performance.now()
        requestAnimationFrame(() => window.frameTimes.push(Math.round(performance.now() - begin)))
      },
      true,
    ),
  )
  for (const [i, kind] of kinds.entries()) {
    const n = mid + i,
      target = topic(n)
    const p = live.locator('p').filter({ hasText: target }).first()
    const offset = target.length + 3
    await p.evaluate((el, offset) => {
      el.scrollIntoView({ block: 'center' })
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      el.closest('.paper').focus({ preventScroll: true })
      getSelection().collapse(text, offset)
      window.activeRun = text
      window.frameTimes = []
    }, offset)
    await frame()

    let typed = ''
    const values = []
    for (const char of '向前走五步到桥头') {
      const begin = t()
      await page.keyboard.insertText(char)
      await frame()
      values.push(Math.round(t() - begin))
      if (shared) {
        typed += char
        assert(
          await peer
            .locator('p')
            .nth(n)
            .evaluate((el, s) => el.textContent.includes(s), typed),
          kind + ' lagged behind in second pane',
        )
      }
    }
    const pos = source.indexOf(target) + offset
    const current = source.slice(0, pos) + '向前走五步到桥头' + source.slice(pos)
    const extra = await page.evaluate(() => ({
      kept: window.activeRun.isConnected && getSelection().focusNode === window.activeRun,
      frames: window.frameTimes,
    }))
    assert((await save()).equals(bytes(current)), kind + ' save')
    const onSave = await page.evaluate(
      () => window.activeRun.isConnected && getSelection().focusNode === window.activeRun,
    )

    console.log('inputs', JSON.stringify({ count, notes, shared, kind, values, onSave, ...extra }))
    assert.equal(extra.frames.length, values.length)
    assert(extra.kept && onSave, kind + ' replaced the active text node')
    await key('Control+z')
    assert((await save()).equals(bytes(source)), kind + ' undo')
  }
  // Move from ordinary prose to the far side of a link while the last
  // insertion may still be pending, then commit and cancel an IME.
  const name = topic(mid + 1)
  const row = live.locator('p').filter({ hasText: name }).first()
  await row.evaluate((p, at) => {
    p.scrollIntoView({ block: 'center' })
    getSelection().collapse(p.querySelector('[data-run]').firstChild, at)
  }, name.length + 3)
  await page.keyboard.insertText('清池')
  const point = await row.evaluate((p) => {
    const run = p.lastElementChild
    const r = document.createRange()
    r.setStart(run.firstChild, 2)
    r.setEnd(run.firstChild, 3)
    const box = r.getBoundingClientRect()
    return { x: box.x + 2, y: box.y + box.height / 2, at: Number(run.dataset.run) }
  })
  const first = source.replace(name + words, name + words.slice(0, 3) + '清池' + words.slice(3))
  const right = first.indexOf('也是这里', first.indexOf(name))
  assert.equal(point.at, right - first.indexOf(name))
  await page.mouse.click(point.x, point.y)
  const compose = (text) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await compose('chun')
  await cdp.send('Input.insertText', { text: '春日' })
  await compose('quxiao')
  await compose('')
  const both = first.slice(0, right + 2) + '春日' + first.slice(right + 2)
  assert((await save()).equals(bytes(both)), 'immediate click and IME after link')
  await key('Control+z')
  assert((await save()).equals(bytes(first)), 'undo IME only')
  await key('Control+z')
  assert((await save()).equals(bytes(source)), 'undo first insertion')
  await key('Control+e')
  await read.waitFor()
  assert.equal(await read.locator('p a[data-href]').count(), Math.floor((count + 3) / 5))
  assert.equal(await read.locator('p a[href^="https://example.org/"]').count(), Math.floor(count / 5))
  if (notes) assert.equal(await read.locator('.footnote-ref a[href="#fn1"]').count(), 1)
  assert.deepEqual(errors, [])
  console.log('PASS burst across section types, saved bytes, one undo and reading links')
} finally {
  await quit()
}
