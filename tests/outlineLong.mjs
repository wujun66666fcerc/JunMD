import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'outline-long-'))
const file = path.join(dir, '步行记录.md')
const n = 2400
const src =
  '# 目录\n\n' +
  Array.from({ length: n }, (_, i) => (i % 800 ? '### ' : '## ') + '记录' + i + '\n\n沿河而下。').join('\n\n')
fs.writeFileSync(file, src)
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/profile')
const bar = page.locator('.active .headings')
const rows = bar.locator('.heading')
const frame = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frame()
}
const toggle = () => key('Control+Shift+1')
const visible = () =>
  bar.evaluate((list) => {
    const r = document.activeElement.getBoundingClientRect()
    const rect = list.getBoundingClientRect()
    return list.contains(document.activeElement) && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1
  })
const focus = async (title) => {
  assert.equal(await bar.locator('button:focus').innerText(), title)
  assert(await visible(), 'focused heading must be in view')
}
try {
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 810, height: 720 })
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '左右分栏', exact: true }).click()
  await page.waitForSelector('.active .paneTitle')
  await frame()
  const timing = await page.evaluate(async () => {
    const button = document.querySelector('.active .paneTitle [aria-label="章节大纲"]')
    const toggle = () => button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    const times = []
    for (let i = 0; i < 6; i++) {
      const start = performance.now()
      toggle()
      await Promise.resolve()
      document.querySelector('.active .outline.transient').getBoundingClientRect()
      times.push(Math.round(performance.now() - start))
      await new Promise(requestAnimationFrame)
      toggle()
      await new Promise(requestAnimationFrame)
    }
    return times
  })
  console.log('open 2401 headings to layout (ms)', timing.join(','))
  await toggle()
  await focus('目录')
  console.log('total headings and mounted rows', n + 1, await rows.count())
  assert((await rows.count()) < 200, 'bounded DOM when opening the outline')
  await key('PageDown')
  assert.match(await bar.locator('button:focus').innerText(), /^记录\d+$/)
  assert(await visible())
  await key('PageUp')
  await focus('目录')
  await key('End')
  await focus('记录2399')
  await key('ArrowLeft')
  await focus('记录1600')
  await key('ArrowLeft')
  await key('End')
  await focus('记录1600')
  await key('ArrowRight')
  await key('ArrowRight')
  await focus('记录1601')
  await key('Home')
  await focus('目录')
  await bar.evaluate((list) => {
    list.scrollTop = list.scrollHeight
  })
  await frame()
  assert.equal(await bar.locator('button:focus').innerText(), '目录', 'scrolling does not discard focus')
  await key('ArrowDown')
  await focus('记录0')
  await bar.evaluate((list) => {
    list.scrollTop = list.scrollHeight / 2
  })
  await frame()
  const hit = await bar.evaluate((list) => {
    const box = list.getBoundingClientRect()
    const t = document.elementFromPoint(box.x + 106, box.y + 99)
    return t?.closest('.heading')?.innerText
  })
  assert.match(hit, /记录12\d\d/)
  if (process.argv.includes('--shots')) await shot('outline-long')
  await bar.getByRole('button', { name: hit, exact: true }).click()
  await frame()
  assert.equal(await bar.count(), 0)
  const first = await page.locator('.active .scroll').evaluate((s) => s.scrollTop)
  assert(first > 100000)
  await toggle()
  assert(await visible())
  const current = await bar.locator('.heading.current button').last().innerText()
  await focus(current)
  assert.equal(await bar.locator('button[tabindex="0"]').count(), 1)
  await key('Escape')
  assert.equal(await page.locator('.active .scroll').evaluate((s) => s.scrollTop), first)
  assert.deepEqual(errors, [])
  assert.equal(src, fs.readFileSync(file, 'utf8'))
  console.log('PASS keyboard crosses viewports, collapse, scrolling keeps focus, visible row jump and reopen')
} finally {
  await quit()
}
