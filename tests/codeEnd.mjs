import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root, traceGrip } from './driver.mjs'

// The fence is the very last block. Any following prose masks native
// scrollTop clamping, even if that prose is outside the viewport.
const dir = fs.mkdtempSync(path.join(root, 'end-'))
const file = path.join(dir, '文末代码.md')
const profile = path.basename(dir) + '/data'
const workspace = path.join(dir, 'data', 'workspace.json')
const line = '这是一行测试内容，含有中文、标点和 English words。'
const lines = Array.from({ length: 76 }, (_, i) => '第 ' + i + ' 项 ' + line.repeat(1 + (i % 8)))
const doc = '# 文末测试\n\n' + '上文\n\n'.repeat(40) + '~~~text\n' + lines.join('\n') + '\n~~~'
fs.writeFileSync(file, doc)

async function measure(g) {
  const box = g.parentElement,
    view = g.closest('.scroll')
  const b = box.getBoundingClientRect(),
    h = g.getBoundingClientRect()
  const column = box.parentElement.getBoundingClientRect()
  const body = box.querySelector('pre,.mdLiteral')
  return {
    x: h.left + 12,
    y: h.top + 12,
    h: b.height,
    w: b.width,
    right: b.right - column.right,
    offset: [b.right - h.right, b.bottom - h.bottom],
    tail: b.bottom - body.getBoundingClientRect().bottom,
    scroll: view.scrollTop,
    margin: g.closest('.paper').style.marginBottom,
    overflow: Math.max(body.scrollWidth - body.clientWidth, view.scrollWidth - view.clientWidth),
  }
}
for (const legacy of [false, true]) {
  const { page, delay, errors, quit, shot } = await launch([file], profile)
  try {
    await page.setViewportSize({ width: 1600, height: 900 })
    const grip = page.locator('.codeGrip').first()
    await grip.waitFor()
    await traceGrip(page)
    const cdp = await page.context().newCDPSession(page)
    await delay(380)
    async function dragAtEnd(g, name, overshoot, cancel) {
      const view = g.locator('xpath=ancestor::div[contains(@class,"scroller")][1]')
      await view.evaluate((v) => (v.scrollTop = v.scrollHeight))
      await delay(125)
      const read = () => g.evaluate(measure)
      const base = await read()
      assert.ok(Math.abs(base.right) < 1 && base.h > 2000 && base.scroll > 500, JSON.stringify(base))
      const { x, y } = base
      await page.mouse.move(x, y)
      await page.mouse.down()
      let worst = 0,
        over = 0,
        last
      const loops = name === 'restored' && process.argv.includes('--stress') ? 60 : 1
      for (let round = 0; round < loops; round++)
        for (const [dx, dy] of [
          [0, -190],
          [-80, -215],
          [-250, -185],
          [-190.4, -110],
          [-100, -140],
          [overshoot, -185],
          [-25, -125],
          [0, -190],
        ]) {
          const replay = name === 'restored' && dx === -100
          const previous =
            replay &&
            (await page.evaluate(() => {
              const sample = window.gripTrace.findLast(([kind]) => kind === 'pointermove')
              return { x: sample[1], y: sample[2], timestamp: (performance.timeOrigin + sample[5]) / 1000 }
            }))
          await page.mouse.move(x + dx, y + dy, { steps: 5 })
          if (previous) {
            // Deliver the last valid sample again, out of timestamp order.
            // Its original timestamp and buttons must reach WebView intact.
            await cdp.send('Input.dispatchMouseEvent', {
              type: 'mouseMoved',
              button: 'left',
              buttons: 1,
              ...previous,
            })
            const pair = await page.evaluate(() =>
              window.gripTrace.filter(([kind]) => kind === 'pointermove').slice(-2),
            )
            assert.ok(
              pair[0][5] > pair[1][5] && pair[1][3] === 1 && Math.abs(pair[1][1] - previous.x) < 0.1,
              JSON.stringify(pair),
            )
          }
          await page.evaluate(
            () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))),
          )
          const r = await read()
          const err = Math.max(Math.abs(r.y - y - dy), Math.abs(r.x - x - Math.min(0, dx)))
          worst = Math.max(err, worst)
          over = Math.max(over, r.right)
          const msg = JSON.stringify({ name, dx, dy, base, r, err })
          assert.ok(err < 1.5 && r.right < 0.5 && r.overflow <= 1, msg)
          assert.ok(
            r.offset.every((a) => Math.abs(a) < 1.5),
            msg,
          )
          if (name !== 'edit') assert.ok(r.tail < 1.5, msg)
          last = r
        }
      if (cancel) await page.keyboard.press('Escape')
      await page.mouse.up()
      await delay(260)
      const after = await read()
      const expected = cancel ? base : last
      for (const key of ['x', 'y', 'w', 'h', 'scroll']) {
        assert.ok(Math.abs(after[key] - expected[key]) < 1, JSON.stringify({ key, after, expected }))
      }
      if (!cancel) {
        await shot('code-end')
        // Re-grab while still at the reduced, previously clamped end.
        // Cancelling after both edges must restore this particular position.
        const v = await view.boundingBox()
        await page.mouse.move(after.x, after.y)
        await page.mouse.down()
        for (const down of [true, false]) {
          const edge = down ? v.y + v.height - 3 : v.y + 3
          await page.mouse.move(after.x - 30, edge, { steps: 10 })
          await delay(90)
          const first = await read()
          await delay(340)
          const held = await read()
          assert.ok((held.scroll - first.scroll) * (down ? 1 : -1) > 60, JSON.stringify({ first, held }))
          assert.ok(Math.abs(held.y - first.y) < 1.5 && Math.abs(held.y - edge) < 13 && held.tail < 1.5)
        }
        await page.keyboard.press('Escape')
        await page.mouse.up()
        await delay(130)
        const back = await read()
        assert.equal(back.margin, after.margin)
        assert.ok(
          Math.abs(back.y - after.y) < 1 && Math.abs(back.scroll - after.scroll) < 1,
          JSON.stringify({ back, after }),
        )
        await view.evaluate((v) => (v.scrollTop -= 450))
        await delay(110)
        assert.equal((await read()).margin, '')
        await view.evaluate((v) => (v.scrollTop = v.scrollHeight))
        await delay(110)
        assert.ok(Math.abs((await read()).y - y) < 1.5)
      } else assert.equal(after.margin, base.margin)
      console.log('PASS', name, { loops, worst, over, cancel })
    }
    if (!legacy) {
      await dragAtEnd(grip, 'read', 180, false)
      await delay(380)
      const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
      const meta = state.records[state.layout.pane.doc]
      const sizes = Object.values(meta.codeSize)
      assert.equal(sizes.length, 1)
      assert.ok(Math.abs(sizes[0].width - 790) < 1)
    } else {
      await dragAtEnd(grip, 'restored', 180, true)
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.live')
      await dragAtEnd(grip, 'edit', 180, true)
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.read')
      await page.getByRole('button', { name: '左右分栏', exact: true }).click()
      await page.locator('.pane').nth(1).waitFor()
      await delay(280)
      const other = page.locator('.pane').nth(1).locator('.scroll')
      const before = await other.evaluate((v) => v.scrollTop)
      await dragAtEnd(grip, 'split', 25, true)
      assert.equal(await other.evaluate((v) => v.scrollTop), before)
      assert.ok(
        await page
          .locator('.codeGrip')
          .nth(1)
          .evaluate(measure)
          .then((m) => m.right <= 0.5),
      )
    }
    assert.deepEqual(errors, [])
    assert.equal(fs.readFileSync(file, 'utf8'), doc)
  } catch (e) {
    console.error('Recent pointer events', await page.evaluate(() => window.gripTrace))
    await shot('code-end-failure')
    throw e
  } finally {
    await quit()
  }
  if (!legacy) {
    const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
    const meta = state.records[state.layout.pane.doc]
    const [anchor] = Object.keys(meta.codeSize)
    meta.codeSize[anchor] = { width: 1320, leading: 1.585 }
    meta.codeZoom = { [anchor]: 138.6 }
    fs.writeFileSync(workspace, JSON.stringify(state))
  }
}
