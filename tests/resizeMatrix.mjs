import { launch, root, traceGrip } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'limits-dpi-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '缩放组合.md')
const workspace = path.join(dir, 'data', 'workspace.json')
const listing =
  '~~~text\n' +
  Array.from({ length: 64 }, (_, i) => '排版💡大小 userName_7 文字 \t'.repeat((i % 7) + 1)).join('\n') +
  '\n~~~'
const start = '段落\n\n'.repeat(29)
const middle = start + listing + '\n\n' + start
const text = middle + listing
fs.writeFileSync(file, text)

const seed = await launch([file], profile)
try {
  await seed.page.locator('.codeGrip').last().waitFor()
  await seed.delay(450)
} finally {
  await seed.quit()
}

let runs = 0,
  maxShift = 0,
  maxScroll = 0
function read(g) {
  const v = g.closest('.scroll'),
    box = g.parentElement,
    r = box.getBoundingClientRect(),
    h = g.getBoundingClientRect(),
    view = v.getBoundingClientRect()
  return {
    w: r.width,
    h: r.height,
    top: r.top,
    x: h.x + h.width / 2,
    y: h.y + h.height / 2,
    scroll: v.scrollTop,
    over: r.right - box.parentElement.getBoundingClientRect().right,
    edgeTop: view.top,
    edgeBottom: view.bottom,
    leading: box.style.getPropertyValue('--code-leading'),
    requested: parseFloat(getComputedStyle(box).getPropertyValue('--size')),
    column: v.closest('.sheet').getBoundingClientRect().width,
    font: parseFloat(getComputedStyle(box).fontSize),
    held: g.classList.contains('heldGrip'),
    overflow: box.scrollWidth - box.clientWidth,
  }
}

for (const font of [13, 17, 30]) {
  const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
  state.prefs = { ...state.prefs, size: font }
  const meta = state.records[state.layout.pane.doc]
  // Model a user who saved both limits, then adjusted the size of the window.
  meta.codeSize = {
    [start.length]: { width: 170, leading: 1.36 },
    [middle.length]: { width: 170, leading: 2.04 },
  }
  meta.codeZoom = {
    [start.length]: Math.round(Math.max(60, 1100 / (font * 0.9)) * 10) / 10,
    [middle.length]: 200,
  }
  fs.writeFileSync(workspace, JSON.stringify(state))
  const { page, delay, quit, shot, errors } = await launch([file], profile)
  try {
    await page.locator('.codebox.sized').last().waitFor()
    await traceGrip(page)
    const cdp = await page.context().newCDPSession(page)
    for (const deviceScaleFactor of [1, 1.25, 1.5, 2])
      for (const [width, height] of [
        [1600, 900],
        [1000, 680],
        [780, 530],
      ]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor,
          mobile: false,
        })
        await page.waitForFunction(
          ([w, h, r]) => innerWidth === w && innerHeight === h && Math.abs(devicePixelRatio - r) < 0.01,
          [width, height, deviceScaleFactor],
        )
        await delay(90)
        for (const index of [0, 1]) {
          const g = page.locator('.codeGrip').nth(index)
          await g.evaluate((n) => n.scrollIntoView({ block: 'center' }))
          await delay(70)
          const a = await g.evaluate(read)
          const details = { font, width, deviceScaleFactor, index, a }
          // The narrow layout caps the effective size, preserving the preference.
          const effective = a.column <= 470 ? Math.min(23, font) : font
          assert.ok(
            a.requested === font &&
              a.font === effective &&
              Math.abs(a.w - 170) < 1 &&
              a.leading === (index ? '2.04' : '1.36'),
            JSON.stringify(details),
          )
          await page.mouse.move(a.x, a.y)
          await page.mouse.down()
          for (const y of index ? [a.y + 50, a.edgeBottom - 1] : [a.y - 50, a.edgeTop + 1]) {
            await page.mouse.move(a.x - 20, y, { steps: 2 })
            await delay(80)
            const b = await g.evaluate(read)
            maxShift = Math.max(maxShift, Math.abs(b.top - a.top))
            maxScroll = Math.max(maxScroll, Math.abs(b.scroll - a.scroll))
            assert.ok(b.held && b.overflow <= 1 && b.over < 1, JSON.stringify({ ...details, b }))
            for (const key of ['w', 'h', 'scroll', 'top', 'x', 'y']) {
              assert.ok(Math.abs(a[key] - b[key]) < 1, JSON.stringify({ ...details, b, key }))
            }
          }
          await page.keyboard.press('Escape')
          await page.mouse.up()
          await delay(40)
          const restored = await g.evaluate(read)
          assert.deepEqual(restored, a)
          runs++
        }
      }
    assert.deepEqual(errors, [])
    assert.equal(fs.readFileSync(file, 'utf8'), text)
    console.log('PASS saved limits, edge holds and Escape', { font, runs, maxShift, maxScroll })
  } catch (error) {
    console.error('Recent pointer events', await page.evaluate(() => window.gripTrace))
    await shot('matrix-failure')
    throw error
  } finally {
    await quit()
  }
}
assert.equal(runs, 72)
