import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

// A click can remain perfectly aligned even as all the OTHER rows move.
const dir = fs.mkdtempSync(path.join(root, 'toggle-viewport-'))
const file = path.join(dir, '可视行.md')
let loads = 0
const pending = []
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/slow/')) {
    pending.push(res)
    return
  }
  if (req.url !== '/lake.svg') return res.writeHead(404).end()
  loads++
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' })
  setTimeout(
    () =>
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="162"><rect width="100%" height="100%" fill="silver"/></svg>',
      ),
    160,
  )
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
server.unref()
const text = [
  '![山间](http://127.0.0.1:' + server.address().port + '/lake.svg)',
  '山下有一片草地。',

  '开头\n\n'.repeat(25),
  ...Array.from(
    { length: 18 },
    (_, i) => '记录段落第' + i + '条\n\n~~~' + (i % 2 ? 'js' : '') + '\nlet n = ' + i + '\n~~~',
  ),
  '中间\n\n'.repeat(12),
  '~~~mermaid\ngraph TD\nA --> B --> C --> D --> E --> F --> G\n~~~',
  '![湖面](湖.svg)',
  '图片下方的一段正文。',
  ...Array.from({ length: 7 }, (_, i) => '![湖面' + i + '](湖.svg)'),
  '普通落点',
  '分行\n\n'.repeat(15),
  '---',
  '连续分隔线',
  '***\n___',
  '> 书摘\n>\n> ---\n>\n> 下篇',
  '> ***',
  '- 条目\n\n  ***\n\n  后记',
  '雨后',
  '下节\n\n'.repeat(14),
  '$$\n\\begin{aligned}\n' +
    Array.from({ length: 65 }, (_, i) => 'x_{' + i + '} &= ' + i + '+1').join('\\\\\n') +
    '\n\\end{aligned}\n$$',
  '尾段\n\n'.repeat(22),
  ...[1, 2, 3].map(
    (i) => '![慢图' + i + '](http://127.0.0.1:' + server.address().port + '/slow/' + i + '.svg)',
  ),
  '书写时图片还没出现。',
  '山路\n\n'.repeat(22),
].join('\r\n\r\n')
fs.writeFileSync(file, text)
fs.writeFileSync(
  path.join(dir, '湖.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="162"><rect width="100%" height="100%" fill="#72999a"/></svg>',
)
const { page, delay, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
try {
  await page.setViewportSize({ width: 1240, height: 820 })
  await page.locator('.paper.read .diagram svg').waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.paper .photo img')].every(
      (i) => i.alt.startsWith('慢图') || i.naturalWidth > 0,
    ),
  )
  await delay(130)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.clearBrowserCache')
  const exercise = async (kind, selector, index, height, edge = false) => {
    const focus = page.locator(selector).nth(index)
    const position = await focus.evaluate((target, height) => {
      const sc = target.closest('.scroll')
      sc.scrollTop += target.getBoundingClientRect().top - height
      return sc.scrollTop
    }, height)
    await delay(110)
    const rect = await focus.boundingBox()
    const x = rect.x + (edge ? rect.width + 7 : 35)
    const y = rect.y + rect.height / 2
    await page.evaluate(() => {
      const select = '.paper p,.paper hr,.paper .codebox pre,.paper .photo img,.paper .diagram'
      const viewport = document.querySelector('.paper').closest('.scroll')
      const bounds = viewport.getBoundingClientRect()
      const first = [...document.querySelectorAll(select)]
      const refs = first
        .map((el, i) => [i, el.getBoundingClientRect().top])
        .filter(([i, y]) => y > bounds.top && y < bounds.bottom - 10)
      const trace = (window.trace = { max: 0, scroll: 0, frames: 0, lost: 0 })
      const y = viewport.scrollTop
      const tick = () => {
        if (window.trace !== trace) return
        const items = document.querySelectorAll(select)
        trace.frames++
        trace.scroll = Math.max(trace.scroll, Math.abs(viewport.scrollTop - y))
        for (const [i, top] of refs) {
          const b = items[i].getBoundingClientRect()
          if (!b.height) trace.lost++
          trace.max = Math.max(trace.max, Math.abs(b.top - top))
        }
        requestAnimationFrame(tick)
      }
      tick()
    })
    for (let i = 0; i < 4; i++) {
      await page.mouse.dblclick(x, y, { delay: 22 })
      await page.locator(i % 2 ? '.paper.read' : '.paper.live').waitFor({ timeout: 3000 })
      await delay(115)
      if (i === 0 && kind === 'code') await shot('toggle-edit')
      if (i === 1 && kind === 'code') await shot('toggle-read')
    }
    const result = await page.evaluate(() => {
      const t = window.trace
      window.trace = null
      return t
    })
    console.log(kind, position, result)
    return result
  }
  const top = await exercise('top', '.paper p:has-text("山下有一片草地")', 0, 560)
  const code = await exercise('code', '.paper p:has-text("记录段落第11条")', 0, 630)
  const photo = await exercise('photo', '.paper .photo', 1, 360, true)
  const prose = await exercise('prose', '.paper p:has-text("普通落点")', 0, 390)
  const rules = await exercise('rules', '.paper p:has-text("连续分隔线")', 0, 205)
  for (const item of [top, code, photo, prose, rules]) {
    assert(item.frames > 5)
    assert(item.scroll <= 1.1 && item.max <= 1.1 && item.lost === 0, JSON.stringify(item))
  }
  console.log({ loads })
  // The image edge has no glyph. A change to the height of the object
  // above the click can arrive after the first two frames.
  const picture = page.locator('.paper .photo').nth(1)
  await picture.evaluate((el) => {
    el.closest('.scroll').scrollTop += el.getBoundingClientRect().top - 420
  })
  await delay(100)
  const b = await picture.boundingBox()
  for (const mode of ['live', 'read']) {
    await page.mouse.dblclick(b.x + b.width + 7, b.y + b.height / 2, { delay: 22 })
    await page.locator('.paper.' + mode).waitFor({ timeout: 2500 })
    await delay(100)
    await page
      .locator('.paper .diagram')
      .evaluate((el, on) => (el.style.paddingBottom = on ? '135px' : ''), mode === 'live')
    await delay(150)
    const dy = (await picture.boundingBox()).y - b.y
    console.log('late resize', mode, dy)
    assert(Math.abs(dy) <= 1.1)
  }
  assert.equal(loads, 1)
  const row = page.locator('.paper.read .formula .katex-html .mathnormal').nth(40)
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(110)
  const glyph = await row.boundingBox()
  const x = glyph.x + glyph.width / 2,
    y = glyph.y + glyph.height / 2
  await page.mouse.dblclick(x, y)
  await page.locator('.paper.live .expression.expose > .notation').waitFor({ timeout: 2500 })
  await delay(120)
  const caret = await page.evaluate(() => {
    const r = getSelection().getRangeAt(0)
    const rect = r.getBoundingClientRect()
    return {
      y: rect.y + rect.height / 2,
      tex: r.startContainer.textContent.slice(r.startOffset, r.startOffset + 6),
    }
  })
  console.log('aligned', y, caret)
  assert.equal(caret.tex, 'x_{40}')
  assert(Math.abs(caret.y - y) <= 1.1)
  await page.mouse.dblclick(x, y)
  await row.waitFor({ timeout: 2500 })
  await delay(120)
  assert(Math.abs((await row.boundingBox()).y - glyph.y) <= 1.1)
  // Images which were still in flight at entry finish one by one above
  // a new insertion. They must not push that insertion off the screen.
  const para = page.locator('.paper p:has-text("书写时")')
  await para.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(120)
  const box = await para.boundingBox()
  await page.mouse.dblclick(box.x + 49, box.y + box.height / 2)
  await page.locator('.paper.live').waitFor()
  await page.keyboard.insertText('晴')
  await delay(80)
  const insertion = () => page.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().y)
  const initial = await insertion()
  assert.equal(pending.length, 3)
  for (const res of pending) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' })
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="380" height="340"></svg>')
    await delay(140)
    assert(Math.abs((await insertion()) - initial) <= 1.1)
  }
  assert.equal(
    await page
      .locator('.photo img[alt^="慢图"]')
      .evaluateAll((imgs) => imgs.filter((img) => img.naturalWidth).length),
    3,
  )
  assert((await page.locator('.paper').textContent()).includes('晴'))
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+e')
  await page.locator('.paper.read').waitFor()
  await delay(180)
  assert(!(await page.locator('.paper').textContent()).includes('晴'))
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), text)
} finally {
  server.close()
  server.closeAllConnections()
  await quit()
}
