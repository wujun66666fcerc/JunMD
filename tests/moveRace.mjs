import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'late-move-'))
const home = path.join(dir, 'UserData', 'Home')
const src = path.join(home, '草稿'),
  dest = path.join(home, '新稿')
fs.mkdirSync(path.join(src, 'img'), { recursive: true })
fs.mkdirSync(dest, { recursive: true })
const png = fs.readFileSync('.build/app/ui/mark.png')
const hash = createHash('sha256').update(png).digest('hex').toUpperCase()
const n = 180
const records = {}
const first = '第0篇.md',
  last = '第' + (n - 1) + '篇.md'
const assets = new Map()
const children = Array.from({ length: n }, (_, i) => {
  const id = 'm' + i,
    name = '第' + i + '篇.md'
  const rel = 'img/jun-' + i.toString(16).padStart(32, '0') + '.png',
    srcPath = path.join(src, name)
  const hasPhoto = i === 0 || i === n - 1
  const text = '# 文章 ' + i + (hasPhoto ? '\r\n\r\n![图](' + rel + ')' : '')
  const file = path.join(src, rel)
  if (hasPhoto) {
    fs.writeFileSync(file, png)
    assets.set(i, rel)
  }
  fs.writeFileSync(srcPath, text)
  records[id] = {
    id,
    name,
    path: srcPath,
    assets: hasPhoto ? [{ path: file, hash }] : [],
    tags: [],
    notes: [],
    userFile: true,
  }
  return { id: 'row' + i, name: '', doc: id, children: [] }
})
const state = path.join(dir, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'other', name: '其他', children: [] },
          { id: 'folder', name: '草稿', children },
        ],
      },
    ],
  }),
)
const origin = path.join(src, first),
  moved = path.join(dest, first),
  collide = path.join(dest, last)
const firstPhoto = path.join(dest, assets.get(0))
const lastPhoto = path.join(dest, assets.get(n - 1))
const recreated = process.argv.includes('--recreated')
const { page, quit, errors, delay } = await launch([origin], path.relative(root, dir))
const before = fs.readFileSync(origin, 'utf8')
let triggered = false,
  failed
try {
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  await page.evaluate(() => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op === 'moveDocuments') {
        native.postMessage = send
        native.addEventListener('message', (e) => {
          if (e.data.id === m.id) window.result = e.data
        })
      }
      send(m)
    }
  })
  await page.locator('#folder').press('F2')
  await page.locator('.treeRow input').fill('新稿')
  // The last name was free at the original check. Create the conflict
  // only when another writer sees the first file appear in the new folder.
  const watch = fs.watch(dest, (_, name) => {
    if (name !== first || triggered || !fs.existsSync(moved)) return
    triggered = true
    try {
      fs.writeFileSync(collide, '目标已有文件', { flag: 'wx' })
      if (recreated) fs.writeFileSync(origin, '旧址新文件', { flag: 'wx' })
    } catch (e) {
      failed = e
    }
  })
  try {
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !!window.result, null, { timeout: 8000 })
    console.log(
      'native response',
      await page.evaluate(() => [!!window.result.error, window.result.result?.length]),
    )
    await delay(530)
  } finally {
    watch.close()
  }
  if (failed) throw failed
  assert(triggered)
  const expected = recreated ? moved : origin
  const real = await page.locator('#row0').getAttribute('title')
  console.log(
    'first original',
    real === moved ? 'destination' : 'origin',
    'pictures kept',
    fs.existsSync(firstPhoto),
    fs.existsSync(lastPhoto),
  )
  assert.equal(fs.readFileSync(expected, 'utf8'), before)
  assert.equal(fs.readFileSync(collide, 'utf8'), '目标已有文件')
  if (recreated) assert.equal(fs.readFileSync(origin, 'utf8'), '旧址新文件')
  assert.equal(real, expected)
  assert.equal(fs.existsSync(firstPhoto), recreated)
  assert(!fs.existsSync(lastPhoto))
  assert.equal(JSON.parse(fs.readFileSync(state, 'utf8')).records.m0.path, expected)
  for (let i = 1; i < n; i++) assert(fs.existsSync(records['m' + i].path))
  await page.locator('#other').press('F2')
  await page.locator('.treeRow input').fill('照片')
  await page.keyboard.press('Enter')
  await delay(380)
  assert.equal(
    await page.locator('#other').getAttribute('title'),
    '照片',
    'unrelated categories remain editable',
  )
  assert.equal(fs.readFileSync(expected, 'utf8'), before)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
