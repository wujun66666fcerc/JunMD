import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
// Record paired runs on the same computer. Timing is diagnostic. Always
// verify focus and text in the actual editor before interpreting a speedup.
const dir = fs.mkdtempSync(path.join(root, 'mode-time-'))
const file = path.join(dir, '城南游记.md')
const n = Number(process.argv.find((v) => /^\d+$/.test(v))) || 8000
assert(n >= 20 && Number.isSafeInteger(n))
const rich = process.argv.includes('--rich')
const code = process.argv.includes('--code')
const spots = [0.4, 0.8, 0.2]
const words = '斜阳照在沿河的石板小路上，向北一直走，可以看到远处的小车站和校舍。'
const title = (i) => '第' + i + '站，'
const text =
  Array.from(
    { length: n },
    (_, i) =>
      (i % 100 === 0 ? '## 地区' + i + '\n\n' : '') +
      title(i) +
      words +
      (rich
        ? ['悠闲的**路人**走过。', '[看路线](#起点)', '日出散步\n回来写日记', '车站外是*面馆*', ''][i % 5]
        : words) +
      (code && i % 6 === 0 ? '\n\n~~~js\nfunction step' + i + '(p){return p+1}\n~~~' : ''),
  ).join('\n\n') + '\n\n## 起点\n\n继续。'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(text))
const startFile = path.join(dir, '开始.md')
fs.writeFileSync(startFile, '# 开始')
const { page, quit, shot, errors, delay } = await launch(
  [startFile],
  path.relative(root, path.join(dir, 'profile')),
)
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const key = (k) => page.keyboard.press(k)
const read = page.locator('.paper.read'),
  live = page.locator('.paper.live')
const metrics = async (c) =>
  Object.fromEntries(
    (await c.send('Performance.getMetrics')).metrics
      .filter((m) =>
        ['LayoutDuration', 'RecalcStyleDuration', 'TaskDuration', 'ScriptDuration', 'Nodes'].includes(m.name),
      )
      .map((m) => [m.name, m.value]),
  )
async function save() {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  return fs.readFileSync(file)
}
try {
  await read.locator('h1').first().waitFor()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const mode = code ? 'code' : rich ? 'rich' : 'plain'
  await delay(240)
  const init = await metrics(cdp)
  const cold = performance.now()
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    file,
  )
  await page.waitForFunction((n) => document.querySelectorAll('.paper.read p').length > n, n)
  await frame()
  const ms = Math.round(performance.now() - cold)
  const then = await metrics(cdp)
  console.log(
    'opening',
    JSON.stringify({
      n,
      mode,
      ms,
      ...Object.fromEntries(
        Object.keys(then).map((k) => [
          k.replace('Duration', ''),
          Math.round((then[k] - init[k]) * (k === 'Nodes' ? 1 : 1000)),
        ]),
      ),
    }),
  )
  await delay(250)
  for (const [index, fraction] of spots.entries()) {
    const id = Math.floor(n * fraction) + 1
    const p = read.locator('p').nth(id)
    const point = await p.evaluate(
      (el, begin) => {
        el.scrollIntoView({ block: 'center' })
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const node = walker.nextNode()
        const r = document.createRange()
        r.setStart(node, begin)
        r.setEnd(node, begin + 1)
        const rect = r.getBoundingClientRect()
        return { x: rect.x + 2, y: rect.y + rect.height / 2, top: rect.y }
      },
      title(id).length + 4,
    )
    await frame()
    await page.mouse.move(point.x, point.y)
    await frame()
    const measure = async (which, action) => {
      await page.evaluate((which) => {
        const type = which === 'live' ? 'click' : 'keydown'
        window.done = -1
        window.published = -1
        window.changes = 0
        const observer = new MutationObserver((list) => {
          for (const m of list) if (m.target.classList?.contains('rendered')) window.changes++
        })
        observer.observe(document.querySelector('.paper'), { childList: true, subtree: true })
        window.addEventListener(
          type,
          function measure(event) {
            if (which === 'live' && event.detail !== 2) return
            window.removeEventListener(type, measure, true)
            const now = performance.now()
            requestAnimationFrame(() => {
              window.published = Math.round(performance.now() - now)
              requestAnimationFrame(() => {
                window.done = Math.round(performance.now() - now)
                observer.disconnect()
              })
            })
          },
          { capture: true },
        )
      }, which)
      const before = await metrics(cdp)
      const start = performance.now()
      await action()
      await page.waitForFunction(
        (which) => window.done >= 0 && !!document.querySelector('.paper.' + which),
        which,
      )
      const wall = Math.round(performance.now() - start)
      const after = await metrics(cdp)
      const dom = await page.evaluate(() => ({
        first: window.published,
        frame: window.done,
        changes: window.changes,
      }))
      const stats = Object.fromEntries(
        Object.keys(after).map((k) => [
          k.replace('Duration', ''),
          Math.round((after[k] - before[k]) * (k === 'Nodes' ? 1 : 1000)),
        ]),
      )
      console.log('timing', JSON.stringify({ n, mode, index, which, wall, ...dom, ...stats }))
    }
    await measure('live', () => page.mouse.dblclick(point.x, point.y))
    const pos = await live
      .locator('p')
      .nth(id)
      .evaluate((el) => {
        const range = getSelection().getRangeAt(0).cloneRange()
        if (!el.contains(range.startContainer)) return { offset: -1 }
        const top = range.getBoundingClientRect().top
        range.setStart(el, 0)
        return {
          offset: range.toString().length,
          top,
          focus: el.closest('.paper') === document.activeElement,
        }
      })
    if (process.argv.includes('--shots') && index === 0) await shot('switch-' + mode)
    assert.equal(pos.offset, title(id).length + 4, 'wrong initial caret ' + JSON.stringify(pos))
    assert(pos.focus)
    assert(Math.abs(pos.top - point.top) < 5, JSON.stringify({ point, pos }))
    if (index === spots.length - 1) {
      const at = text.indexOf(title(id)) + pos.offset
      await page.keyboard.insertText('桥')
      assert((await save()).equals(bytes(text.slice(0, at) + '桥' + text.slice(at))))
      await key('Control+z')
      assert((await save()).equals(bytes(text)))
    }
    await frame()
    await measure('read', () => key('Control+e'))
    await read.locator('p').nth(id).waitFor()
    await frame()
  }
  assert.deepEqual(errors, [])
  console.log('PASS switch time and caret, exact insertion and undo', n, mode)
} finally {
  await quit()
}
