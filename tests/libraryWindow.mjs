import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'library-window-'))
const profile = path.join(dir, 'workspace')
fs.mkdirSync(profile)
const measure = process.argv.includes('--measure')
const count = measure ? 8000 : 3000,
  split = 1350
const records = {}
const files = Array.from({ length: count }, (_, i) => {
  const doc = 'd' + i,
    name = '笔记 ' + String(i).padStart(4, '0') + '.md'
  records[doc] = { id: doc, name, path: path.join(dir, name), notes: [], assets: [], tags: [] }
  return { id: 'r' + i, doc, name: '', children: [] }
})
const group = (id, children) => ({ id, name: id, children })
const tree = [group('junmd-home', files.slice(0, split)), group('资料', [group('分组', files.slice(split))])]
tree[0].name = 'Home'
const end = count - 1
const original = '# 阅读\n\n[末页](<' + records['d' + end].name + '>)'
fs.writeFileSync(records.d0.path, original)
fs.writeFileSync(records.d1.path, '未打开的草稿')
fs.writeFileSync(records['d' + end].path, '# 最后一篇\n\n随手记。')
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, records, tree, width: 240 }),
)
const { page, errors, quit, shot, ctx } = await launch([records.d0.path], path.relative(root, profile))
const list = page.locator('.tree')
const key = async (k) => {
  await page.keyboard.press(k)
  await frame()
}
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const focus = () => page.evaluate(() => document.activeElement?.closest('.treeRow')?.id)
const view = (id) =>
  page.evaluate((id) => {
    const v = document.querySelector('.tree').getBoundingClientRect()
    const box = document.getElementById(id)?.getBoundingClientRect()
    return !!box && box.top >= v.top - 1 && box.bottom <= v.bottom + 1
  }, id)
const scroll = async (value) => {
  await list.evaluate((el, value) => (el.scrollTop = value < 0 ? el.scrollHeight : value), value)
  await frame()
}
try {
  page.setDefaultTimeout(6800)
  await page.setViewportSize({ width: 950, height: 675 })
  await page.waitForSelector('.paper.read h1')
  await page.locator('#r0').focus()
  await key('End')
  const rows = await page.locator('.treeRow[id]').count()
  console.log('mounted count', rows, 'logical', count + 3)
  assert.equal(await focus(), 'r' + end)
  assert(await view('r' + end))
  if (process.argv.includes('--shots')) await shot('tree-window-end')
  await key('ArrowLeft')
  assert.equal(await focus(), '分组')
  assert(await view('分组'))
  await key('ArrowLeft')
  assert.equal(await page.locator('[id="分组"]').getAttribute('aria-expanded'), 'false')
  await key('ArrowRight')
  await key('ArrowRight')
  assert.equal(await focus(), 'r' + split)
  await key('End')
  await key('F2')
  const rename = page.locator('.treeRow input')
  await rename.fill('暂不改名')
  await scroll(0)
  assert.equal(await rename.inputValue(), '暂不改名')
  await key('Escape')
  assert.equal(await focus(), 'r' + end)
  assert(fs.existsSync(records['d' + end].path))
  await key('Home')
  assert.equal(await focus(), 'junmd-home')
  await key('ArrowDown')
  assert.equal(await focus(), 'r0')
  await scroll(-1)
  await key('ArrowDown')
  assert.equal(await focus(), 'r1')
  assert(await view('r1'))
  assert.equal(await list.locator('[role=treeitem][tabindex="0"]').count(), 1)
  await key('PageDown')
  const afterPage = await focus()
  assert(
    Number(afterPage?.slice(1)) > 8 && (await view(afterPage)),
    'PageDown should advance keyboard focus by a page',
  )
  await key('PageUp')
  assert.equal(await focus(), 'r1')
  const probe = await list.evaluate(
    async (el, { count, split }) => {
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      const base = el.getBoundingClientRect()
      const seen = new Set()
      let misses = 0,
        peak = 0
      await frame()
      for (let i = 0; i < 42; i++) {
        el.scrollTop = ((el.scrollHeight - el.clientHeight) * ((i * 13) % 42)) / 41
        await frame()
        const boundary = 37 + split * 34
        const y = el.scrollTop + el.clientHeight * 0.5
        const first = y < boundary
        const start = first ? 38 : boundary + 75
        const n = Math.floor((y - start) / 34)
        if (n < 0) continue
        const index = n + (first ? 0 : split)
        const hit = document
          .elementFromPoint(base.left + 85, base.top + start + n * 34 + 16 - el.scrollTop)
          ?.closest('.treeRow')
        if (hit?.id !== 'r' + index) misses++
        peak = Math.max(peak, el.querySelectorAll('.treeRow').length)
        seen.add(index)
      }
      return { misses, positions: seen.size, peak }
    },
    { count, split },
  )
  console.log('fast scrollbar', probe)
  await scroll(0)
  await page.getByRole('link', { name: '末页' }).click()
  await page.getByRole('heading', { name: '最后一篇' }).waitFor()
  await frame()
  assert(await view('r' + end), 'follow internal link')
  await key('Control+Shift+l')
  await key('Control+Shift+l')
  await frame()
  assert(await view('r' + end), 'reopen at active document')
  await key('Alt+ArrowLeft')
  await page.getByRole('heading', { name: '阅读' }).waitFor()
  await frame()
  assert(await view('r0'), 'history')
  const drag = async () => {
    await scroll(0)
    const b = await page.locator('#r1').boundingBox()
    await page.mouse.move(b.x + 85, b.y + 16)
    await page.mouse.down()
    await page.mouse.move(b.x + 93, b.y + 17)
    await page.locator('.treeCarry').waitFor()
    await scroll(64200)
    const rect = await list.boundingBox()
    await page.mouse.move(rect.x + 100, rect.y + rect.height / 2)
    const preview = page.locator('.previewDrop[data-entry="r1"]')
    await preview.waitFor()
    await frame()
    return (await preview.boundingBox()).y
  }
  await drag()
  await key('Escape')
  await page.mouse.up()
  await frame()
  assert.equal(await list.evaluate((el) => el.scrollTop), 0)
  assert(await view('r1'))
  const expected = await drag()
  await page.mouse.up()
  await frame()
  const dropped = await page.locator('#r1').boundingBox()
  console.log('drop', expected, dropped.y, await focus())
  assert(Math.abs(dropped.y - expected) < 1.1)
  assert.equal(await focus(), 'r1')
  await key('F2')
  assert.equal(await rename.inputValue(), '笔记 0001')
  await key('Escape')
  await page.getByRole('button', { name: '撤销移动' }).click()
  await frame()
  await scroll(0)
  assert(await view('r1'))
  assert.equal(fs.readFileSync(records.d1.path, 'utf8'), '未打开的草稿')
  await page.locator('#r0').click({ modifiers: ['Control'] })
  await scroll(-1)
  await page.locator('#r' + end).click({ modifiers: ['Shift'] })
  const summary = await page.locator('.library .multi').innerText()
  console.log('selection', summary)
  assert(summary.includes(String(count)))
  if (measure) {
    const sess = await ctx.newCDPSession(page)
    await sess.send('Performance.enable')
    const metrics = async () =>
      Object.fromEntries(
        (await sess.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]),
      )
    const probe = async () => {
      const before = await metrics()
      const times = await list.evaluate(async (el) => {
        const frames = []
        let t = performance.now()
        for (let i = 0; i < 70; i++) {
          el.scrollTop = ((el.scrollHeight - el.clientHeight) * ((i * 23) % 70)) / 69
          await new Promise(requestAnimationFrame)
          const now = performance.now()
          frames.push(Math.round(now - t))
          t = now
        }
        frames.sort((a, b) => a - b)
        return [frames[35], frames[66], frames[69], frames.filter((x) => x > 16).length]
      })
      const after = await metrics()
      console.log(
        'frames',
        times,
        'metrics',
        Object.fromEntries(
          ['ScriptDuration', 'TaskDuration', 'RecalcStyleDuration'].map((k) => [
            k,
            Math.round((after[k] - before[k]) * 1000),
          ]),
        ),
      )
    }
    for (let i = 0; i < 3; i++) await probe()
  }
  await scroll(-1)
  await page.locator('#r' + end).focus()
  await key('ArrowUp')
  assert.equal(await focus(), 'r' + (end - 1))
  for (const forcedColors of ['none', 'active']) {
    await page.emulateMedia({ forcedColors })
    await frame()
    const outline = await list.evaluate(
      (el, end) =>
        [end - 1, end - 2].map((i) => {
          const row = el.querySelector('#r' + i)
          const css = getComputedStyle(row)
          return [css.outlineStyle, css.outlineWidth, css.outlineOffset, row.getAttribute('aria-selected')]
        }),
      end,
    )
    console.log('selected and focused', forcedColors, outline)
    if (process.argv.includes('--shots')) await shot('tree-multi-' + forcedColors)
    // Fractional Windows scaling rounds outline widths to device pixels.
    assert(
      outline.every(
        ([style, width, offset, selected]) =>
          style === 'solid' && parseFloat(width) > 0 && parseFloat(offset) < 0 && selected === 'true',
      ),
    )
    assert(parseFloat(outline[0][1]) > parseFloat(outline[1][1]))
  }
  assert.equal(fs.readFileSync(records.d0.path, 'utf8'), original)
  assert.deepEqual(errors, [])
  assert(probe.positions >= 40)
  assert.equal(probe.misses, 0)
  assert(probe.peak < 160 && rows < 160, 'viewport bounded')
} finally {
  await quit()
}
