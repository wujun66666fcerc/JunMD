import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'reading-return-'))
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)
const gate = Promise.withResolvers()
const middle = Promise.withResolvers()
const moved = Promise.withResolvers()
let slow = false
const server = http.createServer(async (req, res) => {
  if (slow) await (req.url.startsWith('/b') ? middle : req.url.startsWith('/c') ? moved : gate).promise
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' })
  res.end(
    '<svg xmlns="http://www.w3.org/2000/svg" width="620" height="960"><rect width="100%" height="100%" fill="teal"/></svg>',
  )
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
server.unref()
const titles = ['山谷', '海边', '夜航', '长图', '航线']
const long = '落日照亮回程的小径，在树林里听见晚风。'.repeat(90)
const articles = [
  '走进山谷。\n\n'.repeat(20) + long + '**石桥**' + long,
  '海水退潮。\n\n'.repeat(60),
  '![港口](http://127.0.0.1:' + server.address().port + '/a.svg)\n\n**灯塔**\n\n' + '浪花。\n\n'.repeat(6),
  ...['b', 'c'].map(
    (name) =>
      '![航线](http://127.0.0.1:' +
      server.address().port +
      '/' +
      name +
      '.svg)\n\n' +
      '海上。\n\n'.repeat(60),
  ),
].map((body, i) => ('\ufeff# ' + titles[i] + '\n\n' + body).replaceAll('\n', '\r\n'))
const records = {}
const children = titles.map((name, i) => {
  const doc = 'doc' + i
  const file = path.join(dir, name + '.md')
  fs.writeFileSync(file, articles[i])
  records[doc] = { id: doc, name: path.basename(file), path: file, notes: [], tags: [], assets: [] }
  return { id: 'item' + i, doc, name: '', children: [] }
})
const pane = {
  id: 'p',
  doc: 'doc0',
  mode: 'read',
  outline: false,
  side: 'right',
  width: 230,
  memory: {},
  past: [],
  future: [],
  fold: [],
  spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
}
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    tree: [{ id: 'junmd-home', name: 'Home', children }],
    records,
    layout: { pane },
    active: 'p',
    started: true,
    library: true,
    side: 'left',
    outer: true,
    width: 230,
    unsaved: {},
  }),
)
let app = await launch([], path.relative(root, profile))
const size = (width, height = 680) => app.page.setViewportSize({ width, height })
const ready = async (i) => {
  await app.page.waitForFunction(
    (title) => document.querySelector('.paper.read h1')?.textContent === title,
    titles[i],
  )
  await app.page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
}
const open = async (i, button) => {
  await app.page
    .locator(button ? '[aria-label="' + button + '"]' : '#item' + i)
    .first()
    .click()
  await ready(i)
}
const line = (scroll = false) =>
  app.page.locator('.paper strong').evaluate((el, scroll) => {
    const view = el.closest('.scroll')
    const y = () => el.getBoundingClientRect().top - view.getBoundingClientRect().top
    if (scroll) view.scrollTop += y() - 49
    return y()
  }, scroll)
// Follow a fixed character near the middle of the original line, independent
// of where the bold word wraps at another width.
const character = (at) =>
  app.page.locator('.paper strong').evaluate((el, at) => {
    const p = el.parentElement,
      view = el.closest('.scroll')
    const box = view.getBoundingClientRect()
    const range = new Range()
    range.selectNodeContents(p)
    if (at == null) {
      const caret = document.caretRangeFromPoint(box.left + box.width / 2, el.getBoundingClientRect().top + 8)
      range.setEnd(caret.startContainer, caret.startOffset)
      return range.toString().length
    }
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const text = walker.currentNode
      if (at < text.length) {
        range.setStart(text, at)
        range.setEnd(text, at + 1)
        return range.getBoundingClientRect().top - box.top
      }
      at -= text.length
    }
    throw Error('reading point missing')
  }, at)
const scroll = (y) =>
  app.page.locator('.scroll').evaluate((el, y) => {
    if (y != null) el.scrollTop = y
    return el.scrollTop
  }, y)
try {
  await size(1510)
  await ready(0)
  const start = await line(true)
  const at = await character()
  const expected = await character(at)
  const positions = [expected]
  await open(1)
  const sea = await scroll(791)
  await open(0, '后退')
  assert.ok(Math.abs((await line()) - start) < 1)
  await open(1, '前进')
  assert.equal(await scroll(), sea)
  await size(845)
  await open(0)
  const narrow = await line()
  positions.push(await character(at))
  console.log('wide → narrow, same word y', start, narrow)
  await open(1)
  await open(0)
  const repeat = await line()
  positions.push(await character(at))
  await open(1)
  await size(1510)
  await open(0)
  const wide = await line()
  positions.push(await character(at))
  for (const width of [912, 1280, 770, 1650, 1030, 1510]) {
    await size(width)
    await app.delay(95)
    positions.push(await character(at))
  }
  console.log('reading character across returns and live reflows', positions)
  assert.ok(positions.every((y) => Math.abs(y - expected) < 1))
  console.log('same size and back to wide', repeat, wide)
  await open(2)
  await app.page.waitForFunction(() => document.querySelector('.paper img')?.naturalHeight > 0)
  const lighthouse = await line(true)
  for (const i of [3, 4]) {
    await open(i)
    await app.page.waitForFunction(() => document.querySelector('.paper img')?.naturalHeight > 0)
    await scroll(510)
  }
  await open(1)
  await app.delay(650)
  assert.deepEqual(app.errors, [])
  await app.quit()
  console.log(
    'before restart, lighthouse y',
    lighthouse,
    JSON.parse(fs.readFileSync(state)).layout.pane.memory.doc2.spot,
  )
  slow = true
  app = await launch([], path.relative(root, profile))
  await size(1510, 950)
  await ready(1)
  await open(2)
  await app.delay(150)
  const early = await scroll()
  // Leaving while the page is still too short must retain the real
  // bookmark in this pane's per-document memory too.
  await open(1)
  await open(2)
  assert.equal(await scroll(), 0)
  await size(1510)
  gate.resolve()
  await app.page.waitForFunction(() => document.querySelector('.paper img')?.naturalHeight > 0)
  await app.delay(200)
  const after = await scroll()
  console.log('delayed image', early, after, await line())
  assert.equal(early, 0)
  assert.ok(Math.abs((await line()) - lighthouse) < 1, 'lost line while image was pending')
  assert.ok(after > 800, 'lost bookmark while image was pending')
  for (const y of [narrow, repeat, wide])
    assert.ok(Math.abs(y - start) < 37, 'lost reading line after reflow')
  assert.ok(Math.abs(repeat - narrow) < 1)
  for (const i of [4, 3]) {
    await open(i)
    await app.delay(100)
    assert.ok(Math.abs((await scroll()) - 510) < 1)
    assert.equal(await app.page.locator('.paper img').evaluate((el) => el.naturalHeight), 0)
    if (i === 4) {
      await scroll(0)
      await app.delay(80)
      moved.resolve()
    } else middle.resolve()
    await app.page.waitForFunction(() => document.querySelector('.paper img')?.naturalHeight > 0)
    await app.delay(100)
    console.log(titles[i], 'after image', await scroll())
    assert.ok(Math.abs((await scroll()) - (i === 4 ? 0 : 510)) < 1)
  }
  assert.deepEqual(app.errors, [])
  for (const [i, record] of Object.values(records).entries())
    assert.equal(fs.readFileSync(record.path, 'utf8'), articles[i])
} finally {
  gate.resolve()
  middle.resolve()
  moved.resolve()
  server.close()
  await app.quit()
}
