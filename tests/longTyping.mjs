import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'fast-long-'))
const file = path.join(dir, '跨块键入.md')
const body = '出行 A13 桥东路，红梅初开。'.repeat(process.argv.includes('--large') ? 10000 : 1900)
const bytes = (s) => '\ufeff' + s + '\r\n\r\n下一段。\r\n'
fs.writeFileSync(file, bytes(body))
const { page, errors, quit, delay } = await launch([file], path.basename(dir) + '/profile')
const key = (k) => page.keyboard.press(k)
const text = (t) => page.keyboard.insertText(t)
try {
  await page.waitForSelector('.paper.read')
  const cdp = await page.context().newCDPSession(page)
  await key('Control+e')
  const p = page.locator('.paper.live p').first()
  await p.waitFor()
  await page.evaluate(() => {
    window.probe = []
    const root = document.querySelector('.paper.live')
    for (const event of ['beforeinput', 'compositionend']) {
      root.addEventListener(
        event,
        (e) => {
          if (e.isComposing) return
          const start = performance.now(),
            node = getSelection().focusNode
          requestAnimationFrame(() =>
            window.probe.push([Math.round(performance.now() - start), node.isConnected]),
          )
        },
        true,
      )
    }
  })
  const set = async (at, next = false) => {
    await p.evaluate(
      (el, [at, next]) => {
        el.closest('.live').focus()
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const n = walker.currentNode
          if (at < n.length || (at === n.length && !next)) {
            const r = new Range()
            r.setStart(n, at)
            r.collapse(true)
            getSelection().removeAllRanges()
            getSelection().addRange(r)
            const view = el.closest('.scroll'),
              box = view.getBoundingClientRect(),
              rect = r.getBoundingClientRect()
            view.scrollTop += rect.top - box.top - box.height * 0.4
            return
          }
          at -= n.length
        }
        throw Error('missing offset')
      },
      [at, next],
    )
    await delay(50)
  }
  const offset = () =>
    p.evaluate((el) => {
      const r = getSelection().getRangeAt(0).cloneRange()
      if (!el.contains(r.endContainer)) return -1
      r.setStart(el, 0)
      return r.toString().length
    })
  const at = 20480
  await set(at, true)
  assert.equal(await offset(), at)
  let expected = body
  const insert = (at, s) => (expected = expected.slice(0, at) + s + expected.slice(at))
  for (const [i, ch] of [...'起始山丘下车'].entries()) {
    await text(ch)
    await delay(22)
    insert(at + i, ch)
  }
  await delay(430)
  const burst = await page.evaluate(() => window.probe.splice(0))
  console.log('live burst beforeinput to frame, kept nodes', burst)
  assert.equal(burst.length, 6)
  assert(
    burst.every(([, kept]) => kept),
    'a simple burst should keep the edited text node',
  )
  assert.equal((await p.textContent()) === expected, true)
  assert.equal(await offset(), at + 6)
  await key('Control+z')
  assert.equal((await p.textContent()) === body, true)
  expected = body
  const ime = async (s) =>
    cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length })
  for (const [i, position] of [1024, 20481, 20480, body.length - 1].entries()) {
    await set(position, i === 2)
    await ime('shui')
    await cdp.send('Input.insertText', { text: '水' })
    insert(position, '水')
    await delay(65)
    await ime('qu')
    await ime('')
    await text('尾')
    insert(position + 1, '尾')
    await delay(190)
    assert((await p.textContent()) === expected, 'IME and cancel at ' + position)
    assert.equal(await offset(), position + 2)
  }
  console.log(
    'IME and cancel before frame',
    JSON.stringify(await page.evaluate(() => window.probe.splice(0))),
  )
  await set(1023)
  await key('ArrowRight')
  await key('ArrowRight')
  assert.equal(await offset(), 1025)
  await key('Backspace')
  expected = expected.slice(0, 1024) + expected.slice(1025)
  assert((await p.textContent()) === expected)
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert(fs.readFileSync(file, 'utf8') === bytes(expected))
  assert.deepEqual(errors, [])
  console.log('PASS long burst, IME at start, end and interior of a run, undo, arrows and exact bytes')
} finally {
  await quit()
}
