import { launch, root, traceGrip } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'return-'))
const first = path.join(dir, '末尾图片.md')
const preface = '文末缩放测试。\n\n'.repeat(40)
const image = '![图|450](<wide.svg>)'
fs.writeFileSync(first, preface + image)
fs.writeFileSync(
  path.join(dir, 'wide.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="740"><rect width="960" height="740" fill="teal"/></svg>',
)
const { page, delay, errors, quit } = await launch([first], path.basename(dir) + '/data')
const settle = () =>
  page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
function measure(g) {
  const obj = g.closest('.photo,.formula,.inlineFormula'),
    box = obj.getBoundingClientRect(),
    r = g.getBoundingClientRect()
  const scroll = obj.closest('.scroll')
  return {
    x: r.left + r.width / 2,
    y: r.top + r.height / 2,
    w: box.width,
    h: box.height,
    top: box.top,
    left: box.left,
    scroll: scroll.scrollTop,
    margin: g.closest('.paper').style.marginBottom,
  }
}
let worst = 0,
  count = 0
function same(a, b, label) {
  for (const key of ['scroll', 'w', 'h', 'x', 'y', 'left', 'top']) {
    const err = Math.abs(a[key] - b[key])
    assert.ok(err < 1, JSON.stringify({ label, key, a, b }))
    worst = Math.max(worst, err)
  }
  count++
}
try {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.locator('.photo img').waitFor()
  await traceGrip(page)
  const cdp = await page.context().newCDPSession(page)
  for (const kind of ['photo', 'formula', 'inlineFormula', 'task', 'dash']) {
    const doc = kind === 'photo' ? first : path.join(dir, kind + '.md')
    const constrained = kind === 'task' || kind === 'dash'
    const photo = kind === 'photo' || constrained
    const value =
      preface +
      (constrained
        ? (kind === 'task' ? '- [ ] ' : '-') + '![图|full](<wide.svg>)'
        : kind === 'photo'
          ? image
          : kind === 'formula'
            ? '$$E=mc^2$$'
            : '行内 $a^2$ 测试')
    if (doc !== first) {
      fs.writeFileSync(doc, value)
      await page.evaluate(
        (file) =>
          chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { action: 'files', data: [file] } }),
          ),
        doc,
      )
    }
    const box = page.locator(photo ? '.photo' : '.' + kind).first()
    await box.waitFor()
    await delay(360)
    for (const side of photo ? ['se', 'sw', 'nw', 'ne'] : ['se']) {
      if (photo) await box.locator('img').click()
      const g = box.locator(photo ? '[data-corner=' + side + ']' : '.formulaGrip')
      await g.evaluate((n) => {
        const v = n.closest('.scroll')
        v.scrollTop = v.scrollHeight
      })
      await delay(120)
      const read = () => g.evaluate(measure)
      const base = await read()
      const start = async () => {
        await page.mouse.move(base.x, base.y)
        await page.mouse.down()
      }
      const move = async (dx, dy, n = 3) => {
        await page.mouse.move(
          base.x + (side.endsWith('e') ? dx : -dx),
          base.y + (side.startsWith('s') ? dy : -dy),
          { steps: n },
        )
        await settle()
        return read()
      }
      const cancel = async () => {
        await page.keyboard.press('Escape')
        await page.mouse.up()
        await settle()
        const after = await read()
        same(base, after, kind + ' cancel ' + side)
        assert.equal(after.margin, base.margin)
      }
      await start()
      if (constrained) {
        assert.ok(base.w > 600, 'full-width picture required')
        same(base, await move(50, 35), kind + ' full width ' + side)
        same(base, await move(110, 65), kind + ' extra drag ' + side)
        const back = await move(-42, -23)
        assert.ok(back.w < base.w - 30, JSON.stringify({ base, back }))
        same(base, await move(0, 0), kind + ' return ' + side)
        await cancel()
        continue
      }
      const near = kind === 'photo' ? [-75, -100] : [-18, -30]
      const target = await move(...near)
      assert.ok(target.w < base.w && target.h < base.h, JSON.stringify({ base, target }))
      for (const steps of [1, 6, 2]) {
        const low = await move(-485, -320, steps)
        assert.ok(low.w < target.w, JSON.stringify({ low, target }))
        same(low, await move(-550, -350, steps), kind + ' held at limit')
        same(target, await move(...near, steps), kind + ' reverse ' + side)
        same(base, await move(0, 0, steps), kind + ' retrace ' + side)
      }
      await cancel()
      if (side === 'se') {
        // A physical mouse hover can interrupt a captured drag in WebView.
        // It must cancel, never treat the new coordinates as a resize.
        await start()
        await move(...near)
        assert.equal(await page.locator('.heldGrip').count(), 1)
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          buttons: 0,
          x: base.x + 100,
          y: base.y + 40,
        })
        await settle()
        assert.equal(await page.locator('.heldGrip').count(), 0)
        same(base, await read(), kind + ' lost capture')
        await page.mouse.up()
      }
      if (kind !== 'photo') {
        await start()
        const high = await move(550, 60)
        assert.equal(await g.getAttribute('aria-valuenow'), '200')
        same(high, await move(610, 90), kind + ' maximum')
        same(base, await move(0, 0, 6), kind + ' return from maximum')
        await cancel()
      }
      console.log('PASS EOF', kind, side, { count, worst })
    }
    assert.equal(fs.readFileSync(doc, 'utf8'), value)
    if (constrained) console.log('PASS full width', kind, { count, worst })
  }
  assert.deepEqual(errors, [])
} catch (e) {
  console.error('Recent pointer events', await page.evaluate(() => window.gripTrace))
  throw e
} finally {
  await quit()
}
