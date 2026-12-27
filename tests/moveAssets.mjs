import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'move-attachments-'))
const profile = path.join(dir, 'profile')
const library = path.join(profile, 'UserData')
const source = path.join(library, 'Home', '周报')
const target = path.join(library, '归档', '周报')
const from = path.join(source, 'img'),
  to = path.join(target, 'img')
fs.mkdirSync(from, { recursive: true })
fs.mkdirSync(to, { recursive: true })
const png = fs.readFileSync('.build/app/ui/mark.png')
const hash = createHash('sha256').update(png).digest('hex').toUpperCase()
const names = Array.from('01234', (n) => 'jun-' + n.repeat(32) + '.png')
const assets = names.map((name) => ({ path: path.join(from, name), hash }))
for (const asset of assets) fs.writeFileSync(asset.path, png)
const [shared, link, deleted, code, last] = names
const records = {}
const contents = [
  '\ufeff![配图](img/' +
    shared +
    ')\r\n\r\n[打开原图](./img/' +
    link +
    ')\n\n' +
    '\x60![示例](img/' +
    code +
    ')\x60\r\n',
  '![附件](img/' + last + ')\n\n![同一张](img/' + shared + ')',
]
const children = contents.map((body, i) => {
  const name = '发言' + i + '.md',
    id = 'user' + i,
    file = path.join(source, name)
  fs.writeFileSync(file, body)
  records[id] = {
    id,
    path: file,
    name,
    tags: [],
    notes: [],
    userFile: true,
    assets: i ? [assets[4], assets[0]] : assets.slice(0, 4),
  }
  return { id: 'item' + i, name: '', doc: id, children: [] }
})
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records,
    width: 260,
    tree: [
      { id: 'junmd-home', name: 'Home', children: [{ id: 'weekly', name: '周报', children }] },
      { id: 'archive', name: '归档', children: [] },
    ],
  }),
)
const conflict = path.join(to, last)
const previous = path.join(to, shared)
fs.writeFileSync(previous, png)
const inode = fs.statSync(previous).ino
fs.writeFileSync(conflict, '同名原件')
const failures = []
function check(label, ok) {
  console.log(ok ? 'PASS' : 'FAIL', label)
  if (!ok) failures.push(label)
}
function verify(folder) {
  Object.values(records).forEach(({ name }, i) =>
    assert.equal(fs.readFileSync(path.join(folder, name), 'utf8'), contents[i]),
  )
  for (const asset of assets) assert(fs.readFileSync(asset.path).equals(png))
  assert.equal(fs.statSync(previous).ino, inode)
}
const { page, quit, delay, errors } = await launch([records.user0.path], path.relative(root, profile))
const drag = async () => {
  const a = await page.locator('#weekly').boundingBox(),
    b = await page.locator('#archive').boundingBox()
  await page.mouse.move(a.x + 80, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 6 })
  await delay(180)
  await page.mouse.up()
}
const located = (folder) =>
  page.waitForFunction(
    (file) => document.querySelector('[aria-current=page].treeRow')?.title === file,
    path.join(folder, records.user0.name),
    { timeout: 4500 },
  )
try {
  await located(source)
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  await drag()
  await page.getByText(/同名图片|图片重名/).waitFor({ timeout: 4500 })
  await located(source)
  verify(source)
  assert.equal(fs.readFileSync(conflict, 'utf8'), '同名原件')
  check(
    'second attachment conflict rolls back new images in the whole group',
    fs.readdirSync(to).sort().join() === [shared, last].sort().join(),
  )
  fs.renameSync(conflict, path.join(dir, 'old.png'))
  // Permit reads and checksums but keep the second Markdown file in place.
  // A known lock must be detected before even the first file changes paths.
  const holder = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$stream = [IO.File]::OpenRead($env:JUNMD_QA_READ_LOCK); try { [Console]::WriteLine("ready"); [Console]::ReadLine() | Out-Null } finally { $stream.Dispose() }',
    ],
    { windowsHide: true, env: { ...process.env, JUNMD_QA_READ_LOCK: records.user1.path } },
  )
  const closed = once(holder, 'close')
  try {
    const ready = await Promise.race([once(holder.stdout, 'data'), closed])
    assert.equal(String(ready[0]).trim(), 'ready')
    await page.evaluate(() => {
      const native = chrome.webview,
        send = native.postMessage.bind(native)
      native.postMessage = (message) => {
        if (message.op === 'moveDocuments') {
          native.postMessage = send
          const listen = (e) => {
            if (e.data.id !== message.id) return
            window.moveComplete = !!e.data.error ? 'error' : 'success'
            native.removeEventListener('message', listen)
          }
          native.addEventListener('message', listen)
        }
        send(message)
      }
    })
    const moved = path.join(target, records.user0.name)
    let seen = false
    const watch = fs.watch(target, (_, name) => {
      if (name === records.user0.name) seen = true
    })
    try {
      await drag()
      await page.waitForFunction(() => window.moveComplete, null, { timeout: 5000 })
      assert.equal(await page.evaluate(() => window.moveComplete), 'error')
      await located(source)
      verify(source)
      assert(!fs.existsSync(moved))
      check('a locked original prevents the group from starting', !seen)
      check(
        'second document locked, new images rolled back, existing one retained',
        fs.readdirSync(to).join() === shared,
      )
    } finally {
      watch.close()
    }
  } finally {
    holder.stdin.end('\r\n')
    await closed
  }
  await drag()
  await located(target)
  verify(target)
  assert(!fs.existsSync(records.user0.path))
  assert(!fs.existsSync(records.user1.path))
  check(
    'only genuine pictures and links accompany an unopened document and an open one',
    [shared, link, last].every((n) => fs.readFileSync(path.join(to, n)).equals(png)) &&
      [deleted, code].every((n) => !fs.existsSync(path.join(to, n))),
  )
  await page.locator('#item1').click()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.photo img')].filter((el) => el.naturalWidth).length === 2,
  )
  await page.locator('#item0').click()
  await page.getByRole('button', { name: '撤销移动' }).click()
  await located(source)
  verify(source)
  assert(!fs.existsSync(path.join(target, records.user0.name)))
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
assert.deepEqual(failures, [])
