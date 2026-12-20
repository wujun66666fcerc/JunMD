import { launch, root, traceGrip } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'drift-'))
const file = path.join(dir, '折行临界点.md')
const profile = path.basename(dir) + '/data'
const first = '段落\n\n'.repeat(60)
const fence =
  '~~~text\n' +
  Array.from({ length: 45 }, (_, i) => '代码 ABCD 一二三，'.repeat(2 + (i % 4))).join('\n') +
  '\n~~~'
const body = first + fence + '\n\n' + first
const text = body + fence
fs.writeFileSync(file, text)
const seed = await launch([file], profile)
try {
  await seed.page.locator('.codeGrip').last().waitFor()
  await seed.delay(450)
} finally {
  await seed.quit()
}
const filename = path.join(dir, 'data/workspace.json')
const ws = JSON.parse(fs.readFileSync(filename, 'utf8')),
  m = ws.records[ws.layout.pane.doc]
m.codeSize = { [first.length]: { width: 450, leading: 2.04 }, [body.length]: { width: 170, leading: 1.36 } }
m.codeZoom = { [first.length]: 200, [body.length]: 71.9 }
fs.writeFileSync(filename, JSON.stringify(ws))

const { page, quit, delay, errors } = await launch([file], profile)
try {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.locator('.codebox.sized').last().waitFor()
  await traceGrip(page)
  await delay(250)
  const settle = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
  const read = (g) =>
    g.evaluate((n) => {
      const box = n.parentElement,
        r = box.getBoundingClientRect(),
        h = n.getBoundingClientRect(),
        v = n.closest('.scroll'),
        visible = v.getBoundingClientRect()
      return {
        top: r.top,
        h: r.height,
        w: r.width,
        scroll: v.scrollTop,
        x: h.x + h.width / 2,
        y: h.y + h.height / 2,
        upper: visible.top,
        lower: visible.bottom,
        held: n.classList.contains('heldGrip'),
      }
    })
  const stationary = (a, b, at) => {
    for (const k of ['top', 'scroll', 'w', 'h', 'x', 'y'])
      assert.ok(Math.abs(a[k] - b[k]) < 1, JSON.stringify({ at, k, a, b }))
  }
  for (const sign of [-1, 1]) {
    const grip = page.locator('.codeGrip').nth(sign < 0 ? 1 : 0)
    await grip.evaluate((n, end) => {
      if (end) {
        const s = n.closest('.scroll')
        s.scrollTop = s.scrollHeight
      } else n.scrollIntoView({ block: 'center' })
    }, sign < 0)
    await delay(140)
    const a = await read(grip)
    const down = async () => {
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
    }
    const move = async (dx, dy, steps = 1) => {
      await page.mouse.move(a.x - sign * dx, a.y + sign * dy, { steps })
      await settle()
      const b = await read(grip)
      assert.ok(b.held, 'drag ended early')
      return b
    }
    const cancel = async () => {
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await delay(100)
      stationary(a, await read(grip), 'cancel')
    }
    await down()
    const edge = sign < 0 ? a.y - a.upper - 1 : a.lower - a.y - 1
    // A real change in width can add/remove entire rows. Returning to the
    // original width with the mouse outside the vertical range must unwind it.
    let peak = 0
    for (const [dx, dy] of [
      [23, 165],
      [14, 250],
      [0, 300],
      [16, 320],
      [0, 340],
      [20, edge],
      [0, edge],
    ]) {
      const b = await move(dx, dy)
      if (dx) {
        assert.ok(Math.abs(b.w - a.w + sign * dx) < 1, JSON.stringify({ a, b, dx }))
        peak = Math.max(peak, Math.abs(b.h - a.h))
      } else stationary(a, b, 'width return')
    }
    assert.ok(peak > 5, 'fixture must force actual reflow')
    await delay(160)
    stationary(a, await read(grip), 'edge hold')
    await cancel()
    console.log('PASS changing wrap count and returning to the original width', { sign, peak })
    await down()
    for (let i = 0; i < 28; i++) {
      const b = await move([1, 0, 2, 0, 3, -1, 0][i % 7], 20 + ((edge - 20) * i) / 27)
      stationary(a, b, 'vertical beyond limit with horizontal tremor')
    }
    const back = await move(0, -65, 6)
    assert.ok(
      Math.abs(back.y - a.y + sign * 65) < 1.5 && Math.abs(back.h - a.h) > 40,
      JSON.stringify({ a, back }),
    )
    await cancel()
    // Cross the grip one CSS pixel at a time, then retrace the path.
    await down()
    let last = 0,
      peakStep = 0
    for (let step = 0; step <= 40; step++) {
      const dx = 20 - Math.abs(20 - step)
      const b = await move(dx, 370)
      const offset = Math.abs(a.w - b.w)
      peakStep = Math.max(peakStep, Math.abs(offset - last))
      if (dx >= 11) assert.ok(Math.abs(offset - dx) < 1)
      if (!dx) stationary(a, b, 'return after slow horizontal sweep')
      last = offset
    }
    assert.ok(peakStep <= 1.55, JSON.stringify({ sign, peakStep }))
    await page.mouse.up()
    await delay(230)
    stationary(a, await read(grip), 'release')
    console.log('PASS slow turn, retrace, release', { sign, peakStep })
    // Deliberate horizontal resizing from exactly the same grip must still work.
    await down()
    const across = await move(4, 0)
    assert.ok(Math.abs(across.w - a.w + sign * 4) < 1, JSON.stringify({ a, across }))
    await cancel()
    console.log('PASS saturated vertical, reversal and deliberate horizontal input', sign)
  }
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), text)
} catch (e) {
  console.error('Recent pointer events', await page.evaluate(() => window.gripTrace))
  throw e
} finally {
  await quit()
}
