import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'scale-group-'))
const profile = path.join(dir, 'profile'),
  from = path.join(profile, 'UserData', 'Home', '周记'),
  to = path.join(profile, 'UserData', '备份', '周记')
fs.mkdirSync(path.join(from, 'img'), { recursive: true })
const front = path.join(dir, '首页.md')
fs.writeFileSync(front, '首页')
const count = 120
const png = fs.readFileSync('.build/app/ui/mark.png')
const hash = createHash('sha256').update(png).digest('hex').toUpperCase()
const records = {}
const children = Array.from({ length: count }, (_, i) => {
  const id = 'w' + i,
    name = '周记' + i + '.md',
    file = path.join(from, name)
  const asset = 'jun-' + i.toString(16).padStart(32, '0') + '.png'
  const img = path.join(from, 'img', asset)
  fs.writeFileSync(
    file,
    '# 周记' + i + '\r\n\r\n' + '文本，'.repeat(4100) + '\r\n\r\n![图](img/' + asset + ')\r\n',
  )
  fs.writeFileSync(img, png)
  records[id] = { id, name, path: file, tags: [], notes: [], userFile: true, assets: [{ path: img, hash }] }
  return { id: 'item' + i, doc: id, name: '', children: [] }
})
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [
      { id: 'junmd-home', name: 'Home', children: [{ id: 'weekly', name: '周记', fold: true, children }] },
      { id: 'archive', name: '备份', children: [] },
    ],
  }),
)
const { page, quit, delay, errors } = await launch([front], path.relative(root, profile))
try {
  await page.waitForSelector('#weekly')
  await delay(200)
  const a = await page.locator('#weekly').boundingBox(),
    b = await page.locator('#archive').boundingBox()
  await page.mouse.move(a.x + 70, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 70, b.y + b.height / 2, { steps: 6 })
  await delay(190)
  await page.evaluate(() => {
    const report = (window.report = {})
    const n = chrome.webview,
      send = n.postMessage.bind(n)
    let last, sent, request
    document.addEventListener(
      'pointerup',
      () => {
        report.start = last = performance.now()
        report.max = report.read = 0
        const t = setInterval(() => {
          const now = performance.now()
          report.max = Math.max(report.max, Math.round(now - last))
          last = now
          if (report.done) clearInterval(t)
        }, 10)
      },
      { once: true, capture: true },
    )
    n.postMessage = (msg) => {
      if (msg.op === 'read') report.read++
      if (msg.op === 'moveDocuments') {
        request = msg.id
        sent = performance.now()
        report.prep = Math.round(sent - report.start)
        report.count = msg.moves.length
      }
      send(msg)
    }
    n.addEventListener('message', (e) => {
      if (request && e.data.id === request) {
        report.done = Math.round(performance.now() - report.start)
        report.native = Math.round(performance.now() - sent)
        if (e.data.error) report.error = e.data.error
      }
    })
  })
  await page.mouse.up()
  await page.waitForFunction(() => !!window.report.done, null, { timeout: 20000 })
  await delay(100)
  console.log(await page.evaluate(() => window.report))
  assert.equal(fs.readdirSync(path.join(to, 'img')).length, count)
  assert.equal(fs.readdirSync(to).length, count + 1)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
