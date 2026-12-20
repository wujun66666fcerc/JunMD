import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import fs from 'node:fs'
import path from 'node:path'
const dir = fs.mkdtempSync(path.join(root, 'grips-'))
const file = path.join(dir, '公式缩放.md')
const profile = path.basename(dir) + '/data'
const prose = '上下滚动测试\n\n'.repeat(29)
const sample = [
  '# 曲线与公式',
  '行内 $x^2$ 和另一个 $x^2$ 在同一段。',
  '$$\\int_0^1 x^2\\,dx=\\frac{1}{3}$$',
  // Enough lines for a full viewport of travel without reaching the
  // minimum readable size. Short, saturated blocks are covered separately.
  '~~~text\n' + 'word'.repeat(490) + '\n~~~',
  '![图片](<A.png>)',
  '$$E=mc^2$$',
  '| 表头 | 第二列 |\n|---|---|\n| $x^2$ | $x^2$ |',
].join('\n\n')
fs.writeFileSync(file, prose + sample + '\n\n' + prose)
fs.writeFileSync(
  path.join(dir, 'A.png'),
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="450" height="125"><rect width="450" height="125" fill="#1a615b"/></svg>',
  )
    .render()
    .asPng(),
)
const { page, delay, errors, shot, quit } = await launch([file], profile)
const height = (el) => el.evaluate((n) => n.getBoundingClientRect().height)
const scroll = () => page.locator('.scroll').evaluate((v) => v.scrollTop)
const center = (el) => el.evaluate((n) => n.scrollIntoView({ block: 'center' }))
const box = page.locator('.formula').first()
const grip = box.locator('.formulaGrip')
const inline = page.locator('p .inlineFormula').last()
const code = page.locator('.codeGrip')
const picture = page.locator('.photo')
const getZoom = async (g) => Number(await g.getAttribute('aria-valuenow'))
let worst = 0
async function track(g, edge = false, cancel = true) {
  await center(g)
  await delay(125)
  const view = await page.locator('.scroll').boundingBox()
  const rect = await g.boundingBox()
  const state = () =>
    g.evaluate((g) => {
      const r = g.getBoundingClientRect(),
        box = g.closest('.codebox,.photo,.formula,.inlineFormula').getBoundingClientRect()
      const corner = g.dataset.corner ?? 'se'
      return [
        corner.endsWith('e') ? r.right - box.right : r.left - box.left,
        corner.startsWith('s') ? r.bottom - box.bottom : r.top - box.top,
        box.bottom,
        box.right,
        box.left,
        box.top + g.closest('.scroll').scrollTop,
        getComputedStyle(g.closest('.codebox,.photo,.formula,.inlineFormula')).translate,
      ]
    })
  const start = await state()
  const x = rect.x + rect.width / 2 - 1,
    y = rect.y + rect.height / 2 + 1
  const before = await scroll()
  await page.mouse.move(x, y)
  await page.mouse.down()
  async function move(dx, dy, ms = 45) {
    dx = Math.max(view.x + 2 - rect.x, Math.min(view.x + view.width - rect.width - rect.x - 2, dx))
    await page.mouse.move(x + dx, y + dy, { steps: 3 })
    await delay(ms)
    const r = await g.boundingBox()
    const current = await state()
    if (g !== code) {
      // Media scales along one axis. Transverse pointer movement must
      // never be faked by translating the whole object.
      const anchor = (s) => (g === grip ? (s[3] + s[4]) / 2 : s[4])
      const drift = Math.max(
        Math.abs(anchor(current) - anchor(start)),
        Math.abs(start[5] - current[5]),
        Math.abs(start[0] - current[0]),
        Math.abs(start[1] - current[1]),
      )
      assert.equal(current[6], 'none')
      assert(drift < 1.5, JSON.stringify({ dx, dy, current, start, drift }))
      assert.equal(await page.locator('.movingMedia,.dropLine:visible').count(), 0)
      worst = Math.max(worst, drift)
      return
    }
    const insideY = Math.min(
      view.y + view.height - rect.height - 1 - Math.max(0, -start[1]),
      Math.max(view.y, rect.y + dy),
    )
    const deviation = Math.max(
      Math.abs(r.x - rect.x - dx),
      Math.abs(r.y - insideY),
      Math.abs(start[0] - current[0]),
      Math.abs(start[1] - current[1]),
    )
    assert.ok(
      x + dx >= r.x - 1 && x + dx <= r.x + r.width + 1 && y + dy >= r.y - 1 && y + dy <= r.y + r.height + 1,
      JSON.stringify({ rect, r, dx, dy, x, y, view }),
    )
    if (g === code) assert.ok(current[2] <= view.y + view.height + 0.5)
    assert.ok(deviation < 1.5, JSON.stringify({ rect, r, dx, dy, deviation }))
    worst = Math.max(worst, deviation)
  }
  await move(-64, -5)
  await move(g === code ? -10 : 30, 50)
  if (edge) {
    await move(-10, view.y + view.height - y - 3, g === code ? 340 : 1450)
    const held = await g.boundingBox()
    assert(
      held.y >= view.y - 1 && held.y + held.height <= view.y + view.height + 1,
      JSON.stringify({ view, held }),
    )
    const bottom = await scroll()
    assert.ok(bottom > before + 45, [bottom, before].join(' '))
    await move(-16, view.y - y + 3, 330)
    assert.ok((await scroll()) < bottom - 45)
    await move(-10, 0)
  }
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(100)
  if (cancel) assert.ok(Math.abs((await scroll()) - before) < 2)
  assert.equal(await page.locator('.heldGrip,body.dragging').count(), 0)
}
// Starting inside a scroll band is common with a tall photo or code block.
// Moving back towards the press point must not count as additional travel.
async function returnInsideBand(g, direction) {
  await g.evaluate((grip, sign) => {
    const v = grip.closest('.scroll')
    const r = grip.getBoundingClientRect()
    const b = v.getBoundingClientRect()
    v.scrollTop += r.y + r.height / 2 - (sign < 0 ? b.top + 30 : b.bottom - 30)
  }, direction)
  await delay(100)
  const base = await g.boundingBox()
  const x = base.x + base.width / 2,
    y = base.y + base.height / 2
  const start = await scroll()
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (const offset of [-40, -9, 0]) {
    await page.mouse.move(x, y + direction * offset, { steps: 3 })
    await delay(75)
    assert.equal(await page.locator('.heldGrip').count(), 1)
    const actual = await scroll()
    assert.ok(Math.abs(start - actual) < 1, JSON.stringify({ direction, offset, base, start, actual }))
  }
  const returned = await g.boundingBox()
  assert.ok(
    Math.abs(returned.y - base.y) < 1 && Math.abs(returned.x - base.x) < 1,
    JSON.stringify({ base, returned }),
  )
  await page.mouse.move(x, y + direction * 25)
  await delay(105)
  const after = await scroll()
  assert.ok((after - start) * direction > 5, JSON.stringify({ direction, base, start, after }))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(70)
  assert.ok(Math.abs((await scroll()) - start) < 1)
}
try {
  await page.setViewportSize({ width: 1500, height: 820 })
  await grip.waitFor()
  await page.evaluate(() => {
    window.motion = []
    for (const t of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'gotpointercapture',
      'lostpointercapture',
      'keydown',
      'blur',
      'focus',
    ])
      window.addEventListener(
        t,
        (e) => {
          window.motion.push([
            t,
            e.clientX,
            e.clientY,
            e.pointerId,
            e.target.className ?? e.target.nodeName,
            e.target === window,
            document.hasFocus(),
          ])
        },
        true,
      )
  })
  assert.equal(await page.locator('.formulaGrip').count(), 6)
  await track(code, true)
  await track(grip, true)
  await center(picture)
  await picture.locator('img').click()
  for (const side of ['se', 'nw', 'ne', 'sw'])
    await track(picture.locator('[data-corner=' + side + ']'), side === 'se')
  for (const g of [picture.locator('[data-corner=se]'), code, grip]) {
    for (const direction of [-1, 1]) await returnInsideBand(g, direction)
  }
  console.log('PASS starting near both edges, return and continued drag for image/code/math')
  assert.equal(await getZoom(grip), 100)
  console.log(
    'PASS grip anchoring, upper/lower edge scroll and Escape for image/code/math; max deviation CSS px',
    worst,
  )
  await center(box)
  const h = await height(box.locator('.katex'))
  await track(grip, false, false)
  const scale = await getZoom(grip)
  assert.ok(scale > 100)
  assert.ok((await height(box.locator('.katex'))) > h + 1)
  await inline.hover()
  const inner = inline.locator('.formulaGrip')
  await inner.press('ArrowUp')
  assert.equal(await getZoom(inner), 105)
  assert.equal(await getZoom(page.locator('.inlineFormula .formulaGrip').first()), 100)
  await center(box)
  await page.mouse.move(4, 8)
  await shot('formula')
  await page.locator('h1').dblclick()
  await page.waitForSelector('.live')
  assert.equal(await getZoom(grip), scale)
  assert.equal(await getZoom(inner), 105)
  await page.keyboard.press('Home')
  await page.keyboard.insertText('新增')
  await delay(180)
  assert.equal(await getZoom(grip), scale)
  assert.equal(await getZoom(inner), 105)
  await page.keyboard.press('Control+z')
  await delay(170)
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.read')
  assert.equal(await getZoom(grip), scale)
  await delay(300)
  assert.equal(fs.readFileSync(file, 'utf8'), prose + sample + '\n\n' + prose)
  assert.deepEqual(errors, [])
  console.log(
    'PASS display, inline and repeated equations, scale at drag release, offsets after edit and undo',
  )
} catch (e) {
  console.log(await page.evaluate(() => window.motion?.slice(-28)))
  await shot('grip-failure')
  throw e
} finally {
  await quit()
}
const again = await launch([file], profile)
try {
  const first = again.page.locator('.formulaGrip').nth(2)
  await first.waitFor()
  assert.ok((await getZoom(first)) > 100)
  assert.equal(await getZoom(again.page.locator('.formulaGrip').nth(1)), 105)
  await first.dblclick()
  assert.equal(await getZoom(first), 100)
  console.log('PASS formula zoom survives restart, local only, double click reset')
  const ui = again.page
  await ui.setViewportSize({ width: 1470, height: 770 })
  await ui.getByRole('button', { name: '左右分栏', exact: true }).click()
  const panes = ui.locator('.pane')
  await panes.nth(1).waitFor()
  await again.delay(250)
  const index = await panes.nth(0).evaluate((el) => (el.classList.contains('active') ? 1 : 0))
  const target = panes.nth(index)
  const rail = target.locator('.scroll')
  const other = panes.nth(1 - index).locator('.scroll')
  const handle = target.locator('.formula .formulaGrip').first()
  await center(handle)
  await again.delay(150)
  const r = await handle.boundingBox(),
    v = await rail.boundingBox()
  const offsets = async () => Promise.all([rail, other].map((n) => n.evaluate((el) => el.scrollTop)))
  const [initial, untouched] = await offsets()
  await ui.mouse.move(r.x + 11, r.y + 11)
  await ui.mouse.down()
  await ui.mouse.move(r.x + 15, v.y + v.height - 4, { steps: 6 })
  await again.delay(250)
  const [after, unchanged] = await offsets()
  assert.ok(after > initial + 40)
  assert.equal(unchanged, untouched)
  assert.ok(await target.evaluate((el) => el.classList.contains('active')))
  const [held, equation] = await handle.evaluate((g) =>
    [g, g.closest('.formula')].map((el) => el.getBoundingClientRect().toJSON()),
  )
  assert.ok(held.y + held.height <= v.y + v.height && held.y >= v.y)
  assert.ok(Math.abs(held.y + held.height - equation.y - equation.height - 3) < 1.5)
  await ui.keyboard.press('Escape')
  await ui.mouse.up()
  await again.delay(120)
  assert.deepEqual(await offsets(), [initial, untouched])
  assert.deepEqual(again.errors, [])
  console.log('PASS resize activates the chosen split and auto-scrolls only that split')
} finally {
  await again.quit()
}
