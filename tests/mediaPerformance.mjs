import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'perfDrag-')),
  file = path.join(dir, '长嵌套.md')
fs.writeFileSync(path.join(dir, 'p.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const tokens = ['![图片|95](p.png)', '$x+1$']
const text =
  tokens.join(' 行内 ') +
  '\n\n' +
  Array.from({ length: 800 }, (_, i) => '- 标题' + i + '\n  1. 测试' + i + '\n  2. abc汉字def' + i).join('\n')
fs.writeFileSync(file, text)
const { page, quit, delay, errors } = await launch([file], path.basename(dir) + '/profile')
try {
  await page.setViewportSize({ width: 1340, height: 940 })
  await page.waitForSelector('.inlineFormula .katex')
  await delay(300)
  for (const live of [false, true]) {
    if (live) {
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.live')
    }
    await delay(250)
    for (const obj of ['.photo img', '.inlineFormula']) {
      const data = await page.evaluate(() => {
        const p = document.querySelector('.paper'),
          w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
        const cols = []
        for (let node = w.nextNode(); node && cols.length < 24; node = w.nextNode()) {
          if (!node.data.startsWith('abc汉字def')) continue
          for (let i = 0; i < 8; i++) {
            let r = document.createRange()
            r.setStart(node, i)
            r.collapse(true)
            const b = r.getBoundingClientRect()
            cols.push([b.x, b.y + b.height / 2, node.data.slice(0, 9), i])
          }
        }
        return cols
      })
      assert.equal(data.length, 24)
      const b = await page.locator(obj).first().boundingBox()
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.down()
      await page.evaluate(() => {
        // Measure dispatch to writing the preview, excluding display scanout.
        // Use the last pointer sample in each frame in case moves coalesce.
        let t, x, y
        const marker = document.querySelector('.dropLine')
        const samples = []
        const move = (e) => {
          t = performance.now()
          x = e.clientX
          y = e.clientY
        }
        const mo = new MutationObserver(() => {
          if (t) {
            samples.push([performance.now() - t, Number(marker.dataset.at), x, y])
            t = undefined
          }
        })
        mo.observe(marker, { attributes: true, attributeFilter: ['data-at'] })
        window.addEventListener('pointermove', move, true)
        window.done = () => {
          mo.disconnect()
          window.removeEventListener('pointermove', move, true)
          return samples
        }
      })
      let final
      for (let j = 0; j < 96; j++) {
        const [x, y, k, off] = data[(j * 7) % 24]
        final = text.indexOf(k) + off
        await page.mouse.move(x, y)
      }
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
      const r = await page.evaluate(() => window.done())
      const numbers = r.map((v) => v[0]).sort((a, b) => a - b)
      const missed = r.filter(
        ([, at, x, y]) =>
          !data.some(
            ([cx, cy, key, off]) =>
              Math.abs(cx - x) < 1.5 && Math.abs(cy - y) < 1.5 && at === text.indexOf(key) + off,
          ),
      )
      console.log({
        live,
        obj,
        frames: r.length,
        mid: numbers[Math.floor(numbers.length * 0.5)],
        p95: numbers[Math.floor(numbers.length * 0.95)],
        max: numbers.at(-1),
        missed: missed.length,
        final: r.at(-1)[1] === final,
      })
      assert.deepEqual(missed, [])
      assert.equal(r.at(-1)[1], final)
      await page.keyboard.press('Escape')
      await page.mouse.up()
    }
  }
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
