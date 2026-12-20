import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'limit-'))
const file = path.join(dir, '真实尺寸与视口.md')
const profile = path.basename(dir) + '/data'
const prose = '测试上下文。\n\n'.repeat(29)
const line = '任意一段图文内容与独立代码样例，只允许在真实内容中换行。'
const code = Array.from({ length: 76 }, (_, i) => '第 ' + i + ' 项 ' + line.repeat(1 + (i % 8))).join('\n')
const plain = Array.from({ length: 23 }, (_, i) => 'let x' + i + ' = 42;').join('\n')
const text = [
  prose,
  '![大图](<big.png>)',
  '$$E=mc^2$$',
  '行内 $a^2$ 对照。',
  prose,
  '~~~js\n' + plain + '\n~~~',
  prose,
  '~~~text\n' + Array(20).fill('w'.repeat(76)).join('\n') + '\n~~~',
  prose,
  '~~~text\n' + code + '\n~~~',
].join('\n\n')
fs.writeFileSync(file, text)
fs.writeFileSync(
  path.join(dir, 'big.png'),
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="320"><rect width="960" height="320" fill="#1a615b"/></svg>',
  )
    .render()
    .asPng(),
)

function geometry(n) {
  const el = n.closest('.codebox,.formula,.inlineFormula,.photo')
  const r = el.getBoundingClientRect()
  const g = n.getBoundingClientRect()
  const v = el.closest('.scroll')
  return {
    w: r.width,
    h: r.height,
    top: r.top,
    left: r.left,
    bottom: r.bottom,
    scroll: v.scrollTop,
    margin: el.closest('.paper').style.marginBottom,
    zoom: n.ariaValueNow,
    leading: el.style.getPropertyValue('--code-leading'),
    x: g.x + g.width / 2,
    y: g.y + g.height / 2,
  }
}
const stable = (initial, current) => {
  for (const key of ['w', 'h', 'top', 'bottom', 'left', 'scroll', 'x', 'y']) {
    assert.ok(Math.abs(initial[key] - current[key]) < 1, JSON.stringify({ key, initial, current }))
  }
  for (const key of ['margin', 'zoom', 'leading']) assert.equal(current[key], initial[key], key)
}

for (const reopen of [false, true]) {
  const { page, delay, quit, shot, errors } = await launch([file], profile)
  try {
    await page.setViewportSize({ width: 1600, height: 900 })
    const codeGrip = page.locator('.codeGrip').last()
    await codeGrip.waitFor()
    await delay(350)
    const v = await page.locator('.preview .scroll').boundingBox()
    const upper = v.y + 2,
      lower = v.y + v.height - 2
    const move = async (x, y, steps = 4) => {
      await page.mouse.move(x, y, { steps })
      await page.evaluate(
        () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))),
      )
    }
    const start = async (g, atEnd = false) => {
      await g.evaluate((n, end) => {
        if (!end) return n.scrollIntoView({ block: 'center' })
        const v = n.closest('.scroll')
        v.scrollTop = v.scrollHeight
      }, atEnd)
      await delay(125)
      const pos = await g.evaluate(geometry)
      await page.mouse.move(pos.x, pos.y)
      await page.mouse.down()
      return pos
    }
    const cancel = async (reason = 'escape') => {
      if (reason === 'escape') await page.keyboard.press('Escape')
      if (reason === 'capture')
        await page.evaluate(() => {
          const g = document.querySelector('.heldGrip')
          g.releasePointerCapture(1)
        })
      if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await page.mouse.up()
      await delay(110)
      assert.equal(await page.locator('.heldGrip,[data-resizing],.resizingObject,body.dragging').count(), 0)
    }
    const read = () => codeGrip.evaluate(geometry)
    const base = await start(codeGrip, true)
    if (!reopen) await move(base.x - base.w + 170, base.y, 9)
    const min = await read()
    assert.ok(Math.abs(min.w - 170) < 1 && min.h > v.height && min.leading === '1.36', JSON.stringify(min))
    await page.evaluate(() => {
      const n = [...document.querySelectorAll('.codeGrip')].at(-1)
      const el = n.parentElement
      window.limitTrace = {
        mutations: 0,
        frames: [],
        observer: new MutationObserver((items) => (limitTrace.mutations += items.length)),
      }
      limitTrace.observer.observe(el, { attributes: true, attributeFilter: ['style'] })
      function tick() {
        const r = el.getBoundingClientRect()
        limitTrace.frames.push([r.top, r.height, el.closest('.scroll').scrollTop])
        limitTrace.id = requestAnimationFrame(tick)
      }
      tick()
    })
    for (const y of [min.y - 60, min.y - 200, min.y - 500, upper]) {
      await move(min.x - 24, y, 6)
      stable(min, await read())
    }
    await delay(270)
    const trace = await page.evaluate(() => {
      cancelAnimationFrame(limitTrace.id)
      limitTrace.observer.disconnect()
      return { frames: limitTrace.frames, mutations: limitTrace.mutations }
    })
    for (const [top, h, scroll] of trace.frames) {
      assert.ok(
        Math.abs(top - min.top) < 1 && Math.abs(h - min.h) < 1 && Math.abs(scroll - min.scroll) < 1,
        JSON.stringify({ top, h, scroll, min }),
      )
    }
    assert.ok(trace.frames.length > 5 && trace.mutations <= 3, 'repeated layout writes ' + trace.mutations)
    console.log('PASS tall minimum, top edge, continued overdrag, no false movement', {
      reopen,
      frames: trace.frames.length,
      mutations: trace.mutations,
      maxScroll: Math.max(...trace.frames.map(([, , scroll]) => Math.abs(scroll - min.scroll))),
      maxShift: Math.max(...trace.frames.map(([top]) => Math.abs(top - min.top))),
    })
    if (!reopen) {
      // Keep holding after shrinking from full width. Reflowing and then
      // retracing the path must return to the first reachable corner too.
      for (const dx of [1, 0, 3, 0, 18, 7, 0]) {
        await move(min.x + dx, min.y - 300, 1)
        if (!dx) stable(min, await read())
      }
      await page.mouse.up()
      await delay(480)
      stable(min, await read())
      await shot('limit-reached')
      continue
    }
    await move(min.x, min.y + 90, 12)
    const back = await read()
    assert.ok(back.h > min.h + 60 && Math.abs(back.y - min.y - 90) < 1.5, JSON.stringify({ min, back }))
    await cancel('blur')
    stable(base, await read())

    // Start below the maximum. Cross it in one physical sample, move further,
    // hold at the bottom, return into range and lose pointer capture.
    const high = page.locator('.codeGrip').first()
    for (let i = 0; i < 20; i++) await high.press('ArrowUp')
    const old = await start(high)
    await move(old.x, old.y + 310, 1)
    const max = await high.evaluate(geometry)
    assert.ok(max.leading === '2.04' && max.h > v.height && max.zoom === '200', JSON.stringify({ max, old }))
    assert.ok(Math.abs(max.top - old.top) < 1, JSON.stringify({ old, max }))
    await move(old.x, lower, 15)
    await delay(230)
    stable(max, await high.evaluate(geometry))
    await move(old.x, max.y - 75, 6)
    const inside = await high.evaluate(geometry)
    assert.ok(inside.h < max.h - 50 && Math.abs(inside.y - max.y + 75) < 1.5, JSON.stringify({ max, inside }))
    await cancel('capture')
    stable(old, await high.evaluate(geometry))
    console.log('PASS maximum crossing, bottom edge, reverse, blur and lost capture')
    const sync = page.locator('.codeGrip').nth(1)
    const orig = await start(sync)
    let maxDrift = 0
    for (const dy of [50, 92, 96, 120, 155, 195, 220, 240, 280, 310, 240, 180, 90, 0]) {
      await move(orig.x, orig.y + dy, 1)
      const r = await sync.evaluate(geometry)
      maxDrift = Math.max(maxDrift, Math.abs(r.y - orig.y - dy))
      assert.ok(
        Math.abs(r.h - orig.h - dy) < 2 && Math.abs(r.y - orig.y - dy) < 1.5,
        JSON.stringify({ dy, orig, r }),
      )
    }
    await cancel()
    stable(orig, await sync.evaluate(geometry))
    console.log('PASS simultaneous wrapping, no sudden jumps on forward or reverse drag', { maxDrift })
    const photo = page.locator('.photo')
    for (const side of ['se', 'sw', 'nw', 'ne']) {
      await photo.locator('img').click()
      const grip = photo.locator('[data-corner=' + side + ']')
      const p = await start(grip)
      const sign = side.endsWith('e') ? 1 : -1
      await move(p.x + sign * 120, side.startsWith('s') ? lower : upper, 10)
      await delay(150)
      stable(p, await grip.evaluate(geometry))
      await cancel()
      stable(p, await grip.evaluate(geometry))
    }
    console.log('PASS all four full-width picture corners, no translation or edge scroll at maximum')
    for (const selector of ['.formula', '.inlineFormula']) {
      const box = page.locator(selector).first(),
        g = box.locator('.formulaGrip')
      for (const sign of [1, -1]) {
        await box.hover()
        await g.press('Home')
        for (let i = 0; i < (sign > 0 ? 20 : 8); i++) await g.press(sign > 0 ? 'ArrowUp' : 'ArrowDown')
        const p = await start(g)
        assert.equal(p.zoom, sign > 0 ? '200' : '60')
        await move(p.x + sign * 90, sign > 0 ? lower : upper, 10)
        await delay(170)
        stable(p, await g.evaluate(geometry))
        await cancel()
        stable(p, await g.evaluate(geometry))
      }
    }
    console.log('PASS inline and display equations stop at both limits')
    assert.equal(fs.readFileSync(file, 'utf8'), text)
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('limits-failure')
    throw e
  } finally {
    await quit()
  }
}
