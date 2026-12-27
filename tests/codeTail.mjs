import { launch, root } from './driver.mjs'
import { readCheckpoint } from './fileLock.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'flow-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '有内容的代码块.md')
const workspace = path.join(dir, 'data', 'workspace.json')
const words = '每行长度不相同，混合代码和标点。const foo = 2; 这里继续。'
const code = Array.from({ length: 72 }, (_, i) => '第 ' + i + ' 项 ' + words.repeat(1 + (i % 8))).join('\n')
const header = '# 文档\n\n' + '前文\n\n'.repeat(18)
const doc =
  header + '~~~text\n' + code + '\n~~~\n\n## 下一节\n\n~~~js\nconst n = 42\n~~~\n\n' + '后文\n\n'.repeat(28)
fs.writeFileSync(file, doc)
const disk = () => JSON.parse(readCheckpoint(workspace))
const getMeta = (state) => state.records[state.layout.pane.doc]
const read = async (grip) =>
  grip.evaluate((g) => {
    const b = g.parentElement,
      view = g.closest('.scroll')
    const end = b.querySelector('pre').getBoundingClientRect().bottom
    const rect = b.getBoundingClientRect()
    return {
      w: rect.width,
      h: rect.height,
      bottom: rect.bottom,
      gap: rect.bottom - end,
      scroll: view.scrollTop,
      zoom: g.ariaValueNow,
    }
  })
for (const migration of [false, true]) {
  const { page, delay, quit, errors, shot } = await launch(migration ? [] : [file], profile)
  try {
    await page.setViewportSize({ width: 1600, height: 900 })
    const boxes = page.locator('.codebox'),
      long = boxes.first().locator('.codeGrip'),
      short = boxes.last().locator('.codeGrip')
    await short.waitFor()
    await delay(450)
    const view = await page.locator('.preview .scroll').boundingBox()
    const bottom = view.y + view.height
    if (migration) {
      const restored = await read(long)
      assert.ok(
        restored.h < 50000 && restored.gap < 1.5 && restored.bottom > view.y && restored.bottom < bottom,
        JSON.stringify(restored),
      )
      assert.ok(Math.abs(restored.w - 728.375) < 1)
      assert.equal(restored.zoom, '159.5')
      await page.waitForTimeout(300)
      assert.ok(!('height' in getMeta(disk()).codeSize[header.length]))
      console.log(
        'PASS legacy 406051px box and stale scroll offset, preserving width, font and visible text',
        restored,
      )
      await shot('code-content-restored')
      // A wider viewport shortens the fence. Even when the browser
      // clamps scrollTop, the bookmark must stay inside the same code.
      await page.setViewportSize({ width: 1000, height: 900 })
      await delay(180)
      const narrow = await read(long)
      assert.ok(narrow.w < restored.w && narrow.h > restored.h, JSON.stringify(narrow))
      await page.setViewportSize({ width: 1600, height: 900 })
      await delay(180)
      const wide = await read(long)
      assert.ok(Math.abs(wide.bottom - restored.bottom) < 2, JSON.stringify({ restored, narrow, wide }))
      console.log('PASS narrow and widen while reading near the end of a long fence')
      await page.locator('.paper.read pre').first().dblclick()
      await page.locator('.live').waitFor()
      await page.keyboard.press('Control+a')
      await page.keyboard.insertText('one line')
      await delay(210)
      assert.ok((await read(long)).h < 200)
      await page.keyboard.press('Control+z')
      await delay(200)
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.read')
      await delay(350)
      assert.equal(fs.readFileSync(file, 'utf8'), doc)
      assert.deepEqual(errors, [])
      console.log('PASS replace long code with one line, undo and return to reading')
      continue
    }
    const start = async (grip) => {
      await grip.evaluate((g) => g.scrollIntoView({ block: 'center' }))
      await delay(160)
      const r = await grip.boundingBox()
      await page.mouse.move(r.x + 12, r.y + 12)
      await page.mouse.down()
      return r.x + 12
    }
    const x0 = await start(short)
    const base = await read(short)
    await page.mouse.move(x0 + 28, bottom - 2, { steps: 12 })
    await delay(150)
    const hit = await read(short)
    await delay(630)
    const held = await read(short)
    await page.mouse.up()
    await delay(150)
    assert.equal(hit.zoom, '200')
    assert.ok(
      held.gap < 1.5 && held.h < 145 && held.scroll === base.scroll && held.h === hit.h,
      JSON.stringify(held),
    )
    assert.deepEqual(await read(short), held)
    console.log(
      'PASS short nonempty block reaches font limit without creating blank space or driving scroll',
      held,
    )
    const x = await start(long)
    const origin = await read(long)
    const firstEdge = process.argv.includes('--reverse') ? -1 : 1
    await page.evaluate(() => {
      const g = document.querySelector('.codeGrip'),
        b = g.parentElement,
        pre = b.querySelector('pre'),
        view = g.closest('.scroll'),
        heading = document.querySelector('h2')
      window.samples = []
      function tick() {
        const box = b.getBoundingClientRect(),
          h = g.getBoundingClientRect()
        samples.push({
          y: view.scrollTop,
          bottom: box.bottom,
          grip: h.bottom,
          gap: box.bottom - pre.getBoundingClientRect().bottom,
          after: heading.getBoundingClientRect().top - box.bottom,
          dt: performance.now(),
        })
        window.loop = requestAnimationFrame(tick)
      }
      tick()
    })
    const sample = async (y, dir) => {
      await page.mouse.move(x + 20, y, { steps: 14 })
      await delay(95)
      await page.evaluate(() => (samples.length = 0))
      // Travel beyond half a viewport before reversing. An implementation
      // that counts this motion as pointer movement gets stuck on the way back.
      if (dir === firstEdge) {
        await page.waitForFunction(
          ([start, distance, sign]) =>
            (document.querySelector('.codeGrip').closest('.scroll').scrollTop - start) * sign > distance,
          [origin.scroll, view.height * 0.75, dir],
          { timeout: 5000 },
        )
      } else await delay(660)
      const rows = await page.evaluate(() => samples.splice(0))
      const first = rows[0],
        last = rows.at(-1)
      const travel = (last.y - first.y) * dir
      const drift = Math.max(...rows.map((row) => Math.abs(row.bottom - first.bottom)))
      const gap = Math.max(...rows.map((row) => row.gap))
      const jumps = rows.slice(1).map((row, i) => (row.y - rows[i].y) * dir)
      const frameTimes = rows
        .slice(1)
        .map((row, i) => row.dt - rows[i].dt)
        .sort((a, b) => a - b)
      console.log('edge', dir, {
        frames: rows.length,
        travel,
        drift,
        gap,
        reverse: Math.min(...jumps),
        p95ms: frameTimes[Math.floor(frameTimes.length * 0.95)],
      })
      assert.ok(rows.length > 4 && travel > 125 && drift < 2 && gap < 1.5)
      for (const r of rows) {
        assert.ok(
          r.bottom <= bottom + 0.5 &&
            Math.abs(r.bottom - r.grip) < 1.5 &&
            r.grip >= y - 1 &&
            r.grip <= y + 22,
          JSON.stringify(r),
        )
        assert.ok(Math.abs(r.after - first.after) < 1.5)
      }
      assert.ok(Math.min(...jumps) > -1)
    }
    const edge = (dir) => (dir === 1 ? bottom - 3 : view.y + 3)
    await sample(edge(firstEdge), firstEdge)
    await page.mouse.move(x + 20, edge(firstEdge) - 125 * firstEdge, { steps: 5 })
    await delay(150)
    const middle = await read(long)
    await delay(200)
    assert.deepEqual(await read(long), middle)
    await sample(edge(-firstEdge), -firstEdge)
    await page.mouse.up()
    await delay(80)
    const released = await read(long)
    await delay(350)
    assert.deepEqual(await read(long), released)
    const worst = await page.evaluate(() => {
      cancelAnimationFrame(window.loop)
      return Math.max(...samples.map((r) => r.gap))
    })
    assert.ok(worst < 1.5 && Math.abs(released.bottom - edge(-firstEdge)) < 30)
    assert.equal(fs.readFileSync(file, 'utf8'), doc)
    assert.deepEqual(errors, [])
    console.log('PASS long mixed CJK code, both edges, no reverse scroll or movement on release')
  } catch (error) {
    await shot('code-tail-failure')
    throw error
  } finally {
    await quit()
  }
  if (!migration) {
    const state = disk(),
      m = getMeta(state)
    assert.ok(Object.values(m.codeSize).every((size) => !('height' in size)))
    m.codeSize[header.length] = { width: 728.375, height: 406051.5437, leading: 1.7 }
    m.codeZoom[header.length] = 159.5
    state.layout.pane.spot = { offset: header.length, y: 401782.4, dy: 401696.4, ratio: 0.985 }
    fs.writeFileSync(workspace, JSON.stringify(state))
  }
}
