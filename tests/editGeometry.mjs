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

// A whole quote can occupy most of the viewport. The visible top is not
// a stable substitute for the clicked character when previous rows reflow.
const lateProfile = path.join(profile, 'late')
fs.mkdirSync(lateProfile)
const latePath = path.join(profile, '引用.md')
const example = '漫步到山脚下，沿河的小路在晨雾里延伸，一路上能听到清脆的鸟鸣。'.repeat(22)
const article = [
  '开头\n\n'.repeat(40),
  '~~~mermaid\ngraph TD\nA --> B --> C --> D --> E\n~~~',
  '### 山间行记',
  '> ' + example + ' **路标** ' + example,
  '下山\n\n'.repeat(28),
].join('\n\n')
fs.writeFileSync(latePath, article)
const late = await launch([latePath], path.relative(root, lateProfile))
try {
  const { page, delay, errors } = late
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 752,
    deviceScaleFactor: 1.5,
    mobile: false,
  })
  const quote = page.locator('.paper blockquote p').first()
  const ready = async () => {
    await page.locator('.paper .diagram svg').first().waitFor({ timeout: 8000 })
    await delay(150)
  }
  const measure = () =>
    quote.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const t = walker.nextNode()
      const r = new Range()
      r.setStart(t, 125)
      r.setEnd(t, 126)
      const b = r.getBoundingClientRect()
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
    })
  await ready()
  await quote.evaluate((el) => {
    const sc = el.closest('.scroll')
    sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 350
  })
  await delay(140)
  const start = await measure()
  assert(start.y > 350 && start.y < 720)
  for (let i = 0; i < 4; i++) {
    await page.mouse.dblclick(start.x, start.y, { delay: 26 })
    await page.waitForSelector(i % 2 ? '.paper.read' : '.paper.live')
    await ready()
    const pos = await measure()
    console.log('repeated double-click', i, start, pos)
    assert(Math.abs(pos.y - start.y) <= 1.1, 'late diagram moved the clicked character')
  }
  await page.mouse.dblclick(start.x, start.y)
  await page.waitForSelector('.paper.live')
  await ready()
  const shift = async () => page.locator('.paper h3').evaluate((el) => (el.style.paddingTop = '210px'))
  await shift()
  await delay(120)
  assert(Math.abs((await measure()).y - start.y) <= 1.1, 'late layout moved the quote')
  await page.mouse.wheel(0, 180)
  await delay(250)
  const moved = await measure()
  assert(moved.y < start.y - 100, 'wheel did not take over')
  await page.locator('.paper h3').evaluate((el) => (el.style.paddingTop = '225px'))
  await delay(140)
  assert((await measure()).y < start.y - 80, 'layout overrode wheel')
  assert.deepEqual(errors, [])
} finally {
  await late.quit()
}
assert.equal(fs.readFileSync(latePath, 'utf8'), article)

// An unlinked margin note must not claim a gutter for one frame on every
// switch. Recreate the same physical double-click in a long wrapped quote.
const lost = path.join(profile, 'lost')
fs.mkdirSync(lost)
const lostFile = path.join(lost, '长篇.md')
const text = Array.from({ length: 80 }, (_, i) => '### 行记' + i + '\n\n> ' + example + ' ' + example).join(
  '\n\n',
)
fs.writeFileSync(lostFile, text)
fs.writeFileSync(
  path.join(lost, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records: {
      doc: {
        id: 'doc',
        name: '长篇.md',
        path: lostFile,
        tags: [],
        assets: [],
        notes: [{ ...note, at: -1, quote: '一段已不在正文中的话' }],
      },
    },
  }),
)
const repeated = await launch([lostFile], path.relative(root, lost))
try {
  const { page, delay, errors } = repeated
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 752,
    deviceScaleFactor: 1.5,
    mobile: false,
  })
  const target = page.locator('.paper blockquote p').nth(63)
  const position = () =>
    target.evaluate((el) => {
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      const r = new Range()
      r.setStart(node, 600)
      r.setEnd(node, 601)
      const box = r.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
  await target.waitFor()
  await delay(220)
  await page.locator('.scroll').evaluate(
    (el, y) => {
      el.scrollTop += y - 560
    },
    (await position()).y,
  )
  await delay(160)
  const first = await position()
  for (let i = 0; i < 4; i++) {
    await page.mouse.dblclick(first.x, first.y, { delay: 28 })
    await page.waitForSelector(i % 2 ? '.paper.read' : '.paper.live')
    await delay(150)
    const next = await position()
    console.log('long quote', i, first, next)
    assert(
      Math.abs(first.y - next.y) <= 1.1 && Math.abs(first.x - next.x) <= 1.1,
      'successive clicks lost the line',
    )
  }
  await page.mouse.dblclick(first.x, first.y)
  await page.waitForSelector('.paper.live')
  await page.keyboard.insertText('暮')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  const saved = fs.readFileSync(lostFile, 'utf8')
  const at = saved.indexOf('暮')
  const offset = text.indexOf('> ', text.indexOf('### 行记63\n')) + 2
  assert(at === offset + 600 || at === offset + 601, 'immediate input went to the wrong line')
  assert(saved.replace('暮', '') === text)
  assert.deepEqual(errors, [])
} finally {
  await repeated.quit()
}
