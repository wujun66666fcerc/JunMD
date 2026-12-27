import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'global-load-'))
const source = path.join(dir, '日记.md')
fs.writeFileSync(source, '本周')
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const records = {}
const sparse = process.argv.includes('--sparse')
const count = sparse ? 120 : 300
const per = sparse ? 1 : 1000
const text = (sparse ? '章节正文'.repeat(50000) : '# 标题\r\n\r\n') + '项目清单 今日待办\r\n'.repeat(per)
const sample = path.join(dir, 'sample')
fs.writeFileSync(sample, text)
const children = Array.from({ length: count }, (_, i) => {
  const doc = 'd' + i,
    name = '清单' + String(i).padStart(3, '0') + '.md'
  records[doc] = { id: doc, name, path: path.join(dir, name), assets: [], notes: [], tags: [] }
  try {
    fs.linkSync(sample, records[doc].path)
  } catch {
    fs.copyFileSync(sample, records[doc].path, fs.constants.COPYFILE_EXCL)
  }
  return { id: 'item' + i, name: '', doc, children: [] }
})
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [{ id: 'junmd-home', name: 'Home', fold: true, children }],
  }),
)
const { page, ctx, errors, delay, quit } = await launch([source], path.relative(root, profile))
const session = await ctx.newCDPSession(page)
async function memory() {
  await session.send('HeapProfiler.collectGarbage')
  return (await session.send('Runtime.getHeapUsage')).usedSize / 1024 ** 2
}
try {
  await page.waitForSelector('.paper.read')
  await page.keyboard.press('Control+Shift+f')
  await page.waitForSelector('.results button')
  const input = page.locator('.global header input')
  const key = (k) => page.keyboard.press(k)
  const ready = () => page.waitForSelector('.results[aria-busy=false]', { state: 'attached', timeout: 20000 })
  const measure = async (value) => {
    const before = await memory()
    const stats = await input.evaluate(async (el, value) => {
      const times = [],
        start = performance.now()
      let last = start,
        shown
      const timer = setInterval(() => {
        const t = performance.now()
        times.push(t - last)
        last = t
      }, 10)
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new InputEvent('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      const box = document.querySelector('.results')
      while (performance.now() - start < 25000) {
        const first = box.querySelector('button')
        if (first && shown === undefined) {
          first.getBoundingClientRect()
          shown = Math.round(performance.now() - start)
        }
        if (box.getAttribute('aria-busy') === 'false') break
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      clearInterval(timer)
      return {
        first: shown,
        last: Math.round(performance.now() - start),
        maxGap: Math.round(Math.max(0, ...times)),
        status: document.querySelector('.filters small').textContent,
        rendered: box.querySelectorAll('button').length,
      }
    }, value)
    const memoryAfter = await memory()
    console.log(value, { ...stats, MB: +(memoryAfter - before).toFixed(2) })
    return stats
  }
  const initial = await memory()
  const names = await measure('清单')
  assert.equal(names.status, count * (per + 1) + ' 条结果')
  assert.equal(names.rendered, 60)
  await key('Escape')
  await page.locator('.global').waitFor({ state: 'hidden' })
  await delay(250)
  const closed = await memory()
  console.log('heap MiB before and after closing', initial, closed)
  if (sparse)
    assert(closed - initial < (text.length * count) / 1024 ** 2, 'closing should release the source articles')
  await key('Control+Shift+f')
  await input.fill('')
  await ready()
  const bodies = await measure('待办')
  assert.equal(bodies.status, count * per + ' 条结果')
  assert.equal(bodies.rendered, 60)
  const times = await page.evaluate(
    async (pages) => {
      const box = document.querySelector('.results')
      const spans = []
      for (let i = 0; i < pages; i++) {
        const n = box.children.length
        const t = performance.now()
        box.scrollTop = box.scrollHeight
        while (box.children.length <= n && performance.now() - t < 1000)
          await new Promise(requestAnimationFrame)
        spans.push(Math.round(performance.now() - t))
      }
      return spans
    },
    sparse ? 1 : 18,
  )
  console.log('scroll', times)
  const active = await input.evaluate((el) => {
    const button = document.getElementById(el.getAttribute('aria-activedescendant'))
    return +(button?.getAttribute('aria-posinset') ?? 0)
  })
  console.log('selected after mouse scroll', active)
  const latency = await input.evaluate(async (el) => {
    const times = []
    for (let i = 0; i < 12; i++) {
      const start = performance.now()
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      await new Promise((done) => setTimeout(done, 0))
      document.getElementById(el.getAttribute('aria-activedescendant'))?.getBoundingClientRect()
      times.push(Math.round(performance.now() - start))
    }
    return times
  })
  console.log('keyboard', latency)
  const next = await input.evaluate(
    (el) => +document.getElementById(el.getAttribute('aria-activedescendant'))?.getAttribute('aria-posinset'),
  )
  const continuous = active >= (sparse ? 35 : 950) && next === active + 12
  await input.fill('只搜索这几个字')
  await ready()
  assert.equal(await page.locator('.results button').count(), 0)
  await key('Escape')
  await delay(100)
  console.log('after hide MB', +(await memory()).toFixed(2))
  assert.deepEqual(errors, [])
  assert(continuous, 'keyboard should continue from visible results after scrolling')
} finally {
  await quit()
}
