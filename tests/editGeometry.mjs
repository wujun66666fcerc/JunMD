import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const profile = fs.mkdtempSync(path.join(root, 'edit-geometry-'))
const file = path.join(profile, '行间.md')
const body = Array.from(
  { length: 38 },
  (_, i) => '第' + i + '段 ' + '窗外的山脊铺着一层薄雪，过了石桥就能看见远处的村落。'.repeat(9),
).join('\r\n\r\n')
fs.writeFileSync(file, '\ufeff' + body)
const pane = {
  id: 'p',
  doc: 'doc',
  mode: 'read',
  outline: false,
  side: 'right',
  width: 205,
  fold: [],
  past: [],
  future: [],
  memory: {},
  spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
}
const note = {
  id: 'memo',
  quote: '第18段',
  memo: '保留一条页边笔记',
  at: body.indexOf('第18段'),
  before: '',
  after: '',
  kind: 'highlight',
  color: '#ffcf46',
  tags: [],
}
const state = {
  version: 1,
  started: true,
  library: false,
  active: 'p',
  layout: { pane },
  tree: [{ id: 'junmd-home', name: 'Home', children: [{ id: 'd', doc: 'doc', name: '', children: [] }] }],
  records: { doc: { id: 'doc', name: '行间.md', path: file, notes: [note], tags: [], assets: [] } },
}
fs.writeFileSync(path.join(profile, 'workspace.json'), JSON.stringify(state))
const { page, quit, errors, delay, shot } = await launch([], path.relative(root, profile))
try {
  const cdp = await page.context().newCDPSession(page)
  const target = page.locator('.paper p').filter({ hasText: '第19段 ' }).first()
  const measure = async () =>
    target.evaluate((p) => {
      const box = p.getBoundingClientRect(),
        sc = p.closest('.scroll')
      const r = document.createRange()
      const text = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
      r.setStart(text, 13)
      r.setEnd(text, 14)
      const rect = r.getBoundingClientRect()
      return {
        left: box.left,
        right: box.right,
        y: rect.y + rect.height / 2,
        x: rect.x + rect.width / 2,
        scroll: sc.scrollTop,
      }
    })
  for (const [width, scale] of [
    [850, 1.25],
    [730, 1],
    [1080, 1.5],
    [1440, 1.25],
    [560, 1],
  ]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 740,
      deviceScaleFactor: scale,
      mobile: false,
    })
    await page.locator('.paper.read').waitFor()
    await delay(180)
    await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await delay(200)
    const before = await measure()
    if (width === 850) await shot('geometry-read')
    await page.mouse.dblclick(before.x, before.y)
    await page.locator('.paper.live').waitFor({ timeout: 3000 })
    await delay(220)
    const edit = await measure()
    if (width === 850) await shot('geometry-edit')
    await page.mouse.dblclick(edit.x, edit.y)
    await page.locator('.paper.read').waitFor({ timeout: 3000 })
    await delay(160)
    const after = await measure()
    console.log(width, scale, before, edit, after)
    for (const point of [edit, after]) {
      for (const key of ['left', 'right', 'x', 'y', 'scroll'])
        assert(Math.abs(point[key] - before[key]) <= 1.1, key + ' shifted at ' + width)
    }
  }
  assert.deepEqual(errors, [])
  console.log('PASS double-click in both directions keep paragraph edges and clicked line at five widths')
} finally {
  await quit()
}
assert.equal(fs.readFileSync(file, 'utf8'), '\ufeff' + body)

// Vary the prefix so some inline formatting sits right at a soft wrap.
// Measure glyphs on screen, since code blocks above them can change height.
const mixed = [
  '开头',
  ...Array.from(
    { length: 54 },
    (_, i) => '~~~js\nconst answer = 42\n~~~\n\n' + '山'.repeat(15 + i) + '**加粗内容** 继续走过山坡。',
  ),
  '结尾\n\n'.repeat(24),
].join('\r\n\r\n')
const mixedPath = path.join(profile, '换行位置.md')
fs.writeFileSync(mixedPath, mixed)
const app = await launch([mixedPath], path.relative(root, profile) + '/mixed')
try {
  const { page, delay } = app
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForSelector('.paper.read strong')
  await delay(230)
  const index = await page.locator('.paper strong').evaluateAll((items) => {
    const widths = items.map((n) => n.getBoundingClientRect().left)
    return widths.indexOf(Math.max(...widths))
  })
  const bold = page.locator('.paper strong').nth(index)
  const glyph = () =>
    bold.evaluate((el) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let n
      while ((n = walk.nextNode())) {
        if (!n.data.includes('加粗')) continue
        const range = new Range()
        range.setStart(n, 1)
        range.setEnd(n, 2)
        const r = range.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      }
    })
  await bold.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(160)
  const before = await glyph()
  await page.mouse.dblclick(before.x, before.y)
  await page.waitForSelector('.paper.live')
  await delay(170)
  const edit = await glyph()
  await page.mouse.dblclick(edit.x, edit.y)
  await page.waitForSelector('.paper.read')
  await delay(170)
  const after = await glyph()
  console.log('soft wrap', before, edit, after)
  for (const point of [edit, after])
    for (const key of ['x', 'y']) assert(Math.abs(point[key] - before[key]) <= 1.1, key + ' moved near wrap')
  await page.mouse.dblclick(after.x, after.y)
  await page.waitForSelector('.paper.live')
  await delay(150)
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.read')
  await delay(150)
  assert(Math.abs((await glyph()).y - before.y) <= 1.1, 'Ctrl+E moved the visible line')
  assert.deepEqual(app.errors, [])
} finally {
  await app.quit()
}
assert.equal(fs.readFileSync(mixedPath, 'utf8'), mixed)
