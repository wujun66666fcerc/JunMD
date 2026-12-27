import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'find-latency-'))
const file = path.join(dir, '雨中行.md')
const cross = process.argv.includes('--cross')
const raw = cross || process.argv.includes('--raw')
const live = process.argv.includes('--live')
const dense = process.argv.includes('--dense')
const paragraph = process.argv.includes('--paragraph')
const count = Number(process.argv.find((a) => /^\d+$/.test(a))) || (paragraph ? 20000 : dense ? 4500 : 8000)
const text = paragraph
  ? '青山'.repeat(count)
  : Array.from(
      { length: count },
      (_, i) =>
        '第 ' +
        i +
        ' 站，今天到达' +
        (i % 2 ? '青山' : '青江') +
        '，清点物资。' +
        (dense ? '青山映青鸟，青瓦衬青天。'.repeat(2) : ''),
    ).join('\n\n')
const total = cross ? count - 1 : count * (dense ? 9 : 1)
fs.writeFileSync(file, text)
const { page, errors, quit } = await launch([file], path.basename(dir) + '/data')
try {
  await page.locator('.paper.read p').first().waitFor({ timeout: 12000 })
  if (live || raw) {
    await page.keyboard.press(raw ? 'Control+/' : 'Control+e')
    await page.locator(raw ? '.writer' : '.paper.live').waitFor({ timeout: 12000 })
  }
  await page.keyboard.press('Control+f')
  const field = page.getByRole('textbox', { name: '查找当前文档' })
  await field.waitFor()
  if (cross) {
    await page.locator('.find').getByRole('button', { name: '正则表达式' }).click()
    await field.fill('资。\\n\\n第')
    await page
      .locator('.find small')
      .getByText('1/' + total, { exact: true })
      .waitFor()
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const recalc = async () =>
    (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'RecalcStyleDuration').value
  const before = await recalc()
  // Time input through the next two animation callbacks in the WebView.
  // Keep automation round trips outside the sample. Check every jump.
  const result = await field.evaluate(async (el, cross) => {
    const input = [],
      jumps = [],
      positions = []
    const frame = () => new Promise(requestAnimationFrame)
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    async function time(send) {
      const start = performance.now()
      send()
      await frame()
      await frame()
      return Math.round(performance.now() - start)
    }
    await frame()
    await frame()
    if (!cross)
      for (const word of ['青', '青山', '青山映', '青', '青江', '青', '青天', '青', '清点物资', '青']) {
        input.push(
          await time(() => {
            set.call(el, word)
            el.dispatchEvent(new InputEvent('input', { bubbles: true }))
          }),
        )
      }
    const painted = CSS.highlights.get('find-matches')?.size ?? 0
    for (let i = 0; i < 6; i++) {
      jumps.push(
        await time(() =>
          el.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              shiftKey: i % 2 === 0,
              bubbles: true,
              cancelable: true,
            }),
          ),
        ),
      )
      positions.push(document.querySelector('.find small').textContent)
    }
    return { input, jumps, positions, painted }
  }, cross)
  const styleMs = Math.round(1000 * ((await recalc()) - before))
  assert.deepEqual(
    result.positions,
    Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? total : 1) + '/' + total),
  )
  console.log(
    'find ms',
    JSON.stringify({
      mode: raw ? 'raw' : live ? 'live' : 'read',
      total,
      cross,
      paragraph,
      input: result.input,
      jumps: result.jumps,
      painted: result.painted,
      styleMs,
    }),
  )
  await page.keyboard.press('Escape')
  assert.equal(fs.readFileSync(file, 'utf8') === text, true)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
