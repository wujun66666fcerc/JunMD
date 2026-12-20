import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
const dir = fs.mkdtempSync(path.join(root, 'corner-')),
  profile = path.basename(dir) + '/data'
const file = path.join(dir, '拖动.md')
const doc = [
  '# 右下角',
  '前文\n\n'.repeat(25),
  '~~~text\n' + '只在当前分区内跟随鼠标，保持内容完整。'.repeat(32) + '\n~~~',
  '后文\n\n'.repeat(30),
].join('\n\n')
fs.writeFileSync(file, doc)
let last
for (const reopen of [false, true]) {
  const { page, delay, quit, errors, child } = await launch([file], profile)
  try {
    await page.setViewportSize({ width: 1500, height: 900 })
    const grip = page.locator('.codeGrip')
    await grip.waitFor()
    // Record only geometry and capture state, never any document text.
    await page.evaluate(() => {
      const log = (window.gestures = [])
      function record(e) {
        if (e.type === 'blur' && e.target !== window) return
        const g = document.querySelector('.codeGrip')
        log.push([
          Math.round(performance.now()),
          e.type,
          e.pointerId,
          e.clientX,
          e.clientY,
          e.buttons,
          g?.hasPointerCapture(e.pointerId || 1),
          document.hasFocus(),
          g?.classList.contains('heldGrip'),
        ])
        if (log.length > 36) log.shift()
      }
      for (const event of [
        'pointerdown',
        'pointermove',
        'gotpointercapture',
        'lostpointercapture',
        'pointercancel',
        'pointerup',
        'blur',
      ]) {
        window.addEventListener(event, record, true)
      }
    })
    await grip.evaluate((g) => g.scrollIntoView({ block: 'center' }))
    await delay(180)
    const measure = () =>
      grip.evaluate((g) => {
        const box = g.parentElement,
          b = box.getBoundingClientRect(),
          h = g.getBoundingClientRect(),
          view = box.closest('.scroll')
        return {
          x: b.right,
          y: b.bottom,
          w: b.width,
          h: b.height,
          left: b.left,
          top: b.top,
          gx: h.right,
          gy: h.bottom,
          rx: h.left,
          ry: h.top,
          scroll: view.scrollTop,
          fits:
            box.scrollWidth <= box.clientWidth + 1 &&
            box.scrollHeight <= box.clientHeight + 1 &&
            view.scrollWidth <= view.clientWidth + 1,
        }
      })
    const base = await measure()
    if (reopen) {
      assert.ok(
        Math.abs(base.w - last.w) < 1 && Math.abs(base.h - last.h) < 1,
        JSON.stringify({ base, last }),
      )
      await grip.dblclick()
      await page.waitForFunction(() => !document.querySelector('.codebox.sized'))
      console.log('PASS actual width and height survive restart and reset together')
      continue
    }
    const x = base.gx - 8,
      y = base.gy - 9
    const start = async () => {
      await page.mouse.move(x, y)
      await page.mouse.down()
    }
    await start()
    let max = 0
    const pathSteps = [
      [-42, 0],
      [-84, 0],
      [-84, -22],
      [-84, -44],
      [0, 46],
      [0, 92],
      [-56, -32],
      [-38, 65],
    ]
    const cycles = process.argv.includes('--stress') ? 20 : 1
    for (let i = 0; i < pathSteps.length * cycles; i++) {
      const [dx, dy] = pathSteps[i % pathSteps.length]
      await page.mouse.move(x + dx, y + dy, { steps: 4 })
      await delay(65)
      const r = await measure()
      const err = Math.max(
        Math.abs(r.x - base.x - dx),
        Math.abs(r.y - base.y - dy),
        Math.abs(r.w - base.w - dx),
        Math.abs(r.h - base.h - dy),
        Math.abs(r.gx - base.gx - dx),
        Math.abs(r.gy - base.gy - dy),
      )
      max = Math.max(err, max)
      assert.ok(err < 1.5 && r.fits, JSON.stringify({ i, dx, dy, r, base, err }))
    }
    await page.mouse.up()
    await delay(150)
    last = await measure()
    assert.ok(Math.abs(last.w - base.w + 38) < 1 && Math.abs(last.h - base.h - 65) < 1)
    console.log('PASS linear travel of width/height and actual edges with reflow, release', { cycles, max })
    const v = await page.locator('.preview .scroll').boundingBox()
    await page.mouse.move(last.gx - 8, last.gy - 9)
    await page.mouse.down()
    const bottom = v.y + v.height
    await page.mouse.move(last.gx - 28, bottom - 2, { steps: 6 })
    for (let i = 0; i < 8; i++) {
      await delay(40)
      const r = await measure()
      assert.ok(
        r.y <= bottom &&
          r.y >= bottom - 3 &&
          r.y - r.gy < 1.5 &&
          r.gy >= bottom - 3 &&
          r.x - r.gx < 1.5 &&
          r.fits,
        JSON.stringify(r),
      )
    }
    assert.ok((await measure()).scroll > last.scroll + 75)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(200)
    const back = await measure()
    assert.ok(
      Math.abs(back.h - last.h) < 1 &&
        Math.abs(back.w - last.w) < 1 &&
        Math.abs(back.scroll - last.scroll) < 1,
    )
    assert.equal(fs.readFileSync(file, 'utf8'), doc)
    assert.deepEqual(errors, [])
    console.log('PASS repeated bottom-edge measurements during autoscroll, cancel, no Markdown changes')
    // Normal FormClosing flushes the debounced workspace state before exit.
    const exit = new Promise((ok) => child.once('exit', ok))
    await page.evaluate(() =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'closing' } })),
    )
    assert.equal(await Promise.race([exit, delay(3500).then(() => -1)]), 0)
  } catch (error) {
    if (!page.isClosed())
      console.error('Pointer sequence', JSON.stringify(await page.evaluate(() => window.gestures)))
    throw error
  } finally {
    await quit()
  }
}
