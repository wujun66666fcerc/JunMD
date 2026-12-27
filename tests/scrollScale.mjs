import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'sync-paragraph-'))
const profile = path.join(dir, 'profile'),
  file = path.join(dir, '同一段.md')
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: true } }),
)
const word = '交界处读写'
const text =
  '出行 A13 桥东路，红梅初开。'.repeat(9000) + word + ' 甲🌙乙 👩🏽‍🔬 é 12 甲，'.repeat(1450) + '最后一站。'
const wrap = (part) => '[' + part + '](https://example.org/' + 'a'.repeat(780) + ')'
const source = process.argv.includes('--dense')
  ? '项目 **文档** 沿着 *小河* 前往下一站。'.repeat(2300)
  : text.slice(0, 8038) + wrap(text.slice(8038, 8101)) + text.slice(8101)
const body = source + '\n\n下一段。\n'
fs.writeFileSync(file, body)
const { page, delay, quit, errors } = await launch([file], path.relative(root, profile))
try {
  await page.waitForSelector('.paper.read p')
  await page.setViewportSize({ width: 1030, height: 670 })
  await page.keyboard.press('Control+e')
  const writer = page.locator('.writer')
  await writer.waitFor()
  await delay(250)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async () =>
    Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  for (const leader of [true, false]) {
    for (const fraction of [0.16, 0.69]) {
      await page.evaluate(
        ({ leader, fraction }) => {
          const view = document.querySelector(leader ? '.sourceScroll' : '.preview .scroller')
          view.scrollTop = fraction * view.scrollHeight
        },
        { leader, fraction },
      )
      await delay(100)
      const before = await metrics()
      const result = await page.evaluate(async (leader) => {
        const a = document.querySelector(leader ? '.sourceScroll' : '.preview .scroller')
        const b = document.querySelector(leader ? '.preview .scroller' : '.sourceScroll')
        const frames = [],
          steps = [],
          cpus = []
        let time = await new Promise(requestAnimationFrame),
          last = b.scrollTop
        for (let i = 0; i < 40; i++) {
          a.scrollTop += 23
          const t = await new Promise(requestAnimationFrame)
          cpus.push(performance.now() - t)
          frames.push(t - time)
          steps.push(b.scrollTop - last)
          last = b.scrollTop
          time = t
        }
        function summary(values) {
          values.sort((a, b) => a - b)
          return [values[0], values[20], values[37], values.at(-1)].map((v) => +v.toFixed(1))
        }
        return { steps: summary(steps), frames: summary(frames), cpu: summary(cpus) }
      }, leader)
      const after = await metrics()
      const avg = Object.fromEntries(
        ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration'].map((k) => [
          k,
          +((after[k] - before[k]) * 25).toFixed(2),
        ]),
      )
      console.log(leader ? 'source' : 'preview', fraction, JSON.stringify(result), JSON.stringify(avg))
      assert(result.steps[0] >= 0 && result.steps[1] > 0, 'the follower moved backwards or stopped following')
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
