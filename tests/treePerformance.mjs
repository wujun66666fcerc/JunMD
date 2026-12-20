import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
const count = Number(process.argv[2] || 1000)
const dir = fs.mkdtempSync(path.join(root, 'treeSpeed-'))
const records = {}
const rows = Array.from({ length: count }, (_, i) => {
  const doc = 'd' + i,
    name = '读书摘记 ' + String(i + 1).padStart(4, '0') + '.md'
  records[doc] = { id: doc, name, path: path.join(dir, name), tags: [], notes: [], assets: [] }
  return { id: 'entry' + i, name: '', doc, children: [] }
})
fs.writeFileSync(records.d0.path, '# 读书摘记\n\n我们是如何记住一段话的？\n')
fs.writeFileSync(
  path.join(dir, 'workspace.json'),
  JSON.stringify({
    version: 1,
    library: true,
    width: 265,
    tree: [{ id: 'junmd-home', name: 'Home', children: rows }],
    records,
  }),
)
const { page, quit, delay, errors } = await launch([records.d0.path], path.basename(dir))
try {
  await page.waitForSelector('#entry10')
  await delay(650)
  const box = await page.locator('#entry10').boundingBox()
  const x = box.x + 100,
    y = box.y + 15
  const settle = process.argv.includes('--settle')
  const destination = await page.locator('#entry9').boundingBox()
  await page.evaluate(
    (target) => {
      window.framesMs = []
      window.dragStats = { input: null, layout: null }
      const tree = document.querySelector('.tree')
      document.addEventListener(
        'pointermove',
        (e) => {
          if (e.buttons === 1 && dragStats.input === null) dragStats.input = performance.now()
        },
        true,
      )
      const observer = new MutationObserver(() => {
        const el = tree.querySelector('.treeStage .previewDrop,.treeRow.before,.treeRow.after,.treeRow.in')
        if (el && dragStats.input !== null) {
          const check = () => {
            const top = el.getBoundingClientRect().top
            if (Math.abs(top - target) < 0.1)
              dragStats.atDestination = Math.round(performance.now() - dragStats.input)
            else if (el.isConnected && performance.now() - dragStats.input < 500) requestAnimationFrame(check)
          }
          if (target !== null) check()
          else el.getBoundingClientRect()
          dragStats.layout = Math.round(performance.now() - dragStats.input)
          observer.disconnect()
        }
      })
      observer.observe(tree, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
      window.events = { dragover: 0, pointermove: 0 }
      for (const type in events) document.addEventListener(type, () => events[type]++, true)
      const now = performance.now()
      let prev = now
      window.moving = true
      function tick() {
        const next = performance.now()
        framesMs.push(Math.round(next - prev))
        prev = next
        if (moving) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    settle ? destination.y : null,
  )
  await page.mouse.move(x, y)
  await page.mouse.down()
  const start = performance.now()
  // Start on another row. The pickup row itself has no drop preview.
  await page.mouse.move(x, y - 38)
  // Observe the actual destination without moving the pointer again.
  // This measurement is kept separate from the continuous-motion trial.
  if (settle) {
    await delay(560)
    const stats = await page.evaluate(() => ({
      firstLayout: dragStats.layout,
      atDestination: dragStats.atDestination,
    }))
    await page.mouse.up()
    assert(Number.isFinite(stats.atDestination), JSON.stringify(stats))
    const actual = await page.locator('#entry10').boundingBox()
    assert(Math.abs(actual.y - destination.y) < 1)
    console.log({ count, ...stats })
    assert.deepEqual(errors, [])
  } else {
    await page.mouse.move(x, y - 40)
    const first = performance.now() - start
    for (let pass = 0; pass < 3; pass++)
      for (let step = 0; step < 15; step++)
        await page.mouse.move(x, y - (pass % 2 ? 14 - step : step) * 17 - 25)
    const elapsed = performance.now() - start
    await delay(180)
    const stats = await page.evaluate(() => {
      window.moving = false
      const frames = window.framesMs.sort((a, b) => a - b)
      return {
        toFirstDropFeedback: window.dragStats.layout,
        events: window.events,
        frames: frames.length,
        p95: frames[Math.floor(frames.length * 0.95)],
        max: frames.at(-1),
        longFrames: frames.filter((f) => f > 32).length,
        preview: document.querySelector('.treeRow.previewDrop')?.textContent,
        lines: document.querySelectorAll('.treeRow.before,.treeRow.after').length,
      }
    })
    const end = performance.now()
    await page.mouse.up()
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    console.log({
      count,
      driverFirstMoves: Math.round(first),
      driverMoves: Math.round(elapsed),
      release: Math.round(performance.now() - end),
      ...stats,
    })
    await delay(200)
    assert.deepEqual(errors, [])
  }
} finally {
  await quit()
}
