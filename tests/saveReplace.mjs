import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'safe-replace-'))
const file = path.join(dir, '接着编辑.md')
fs.writeFileSync(file, '开头')
const { page, errors, rpc, quit } = await launch([file], path.basename(dir) + '/profile')
const progress = new Map()
const stress = process.argv.includes('--stress')
const serial = () => fs.mkdtempSync(path.join(dir, 'case-'))
const read = (path) => fs.readFileSync(path, 'utf8')
const base = '磁盘旧版'
const external = '外部新版本'
const busy = ['EBUSY', 'EPERM', 'ENOENT']

// Supply the same retained-backup result to the page on a real save.
async function retainedBackup() {
  await page.locator('.paper.read p').waitFor()
  await page.evaluate(() => {
    const wv = chrome.webview,
      post = wv.postMessage.bind(wv)
    let first = true
    wv.postMessage = (m) => {
      if (m.op === 'save' && first) {
        first = false
        post({ ...m, id: -m.id })
      } else post(m)
    }
    wv.addEventListener('message', ({ data }) => {
      if (data.id < 0)
        wv.dispatchEvent(
          new MessageEvent('message', {
            data: { ...data, id: -data.id, result: { hash: data.result, images: [], retained: 'kept.bak' } },
          }),
        )
    })
  })
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').focus()
  await page.keyboard.press('Control+End')
  for (const c of ['甲', '乙']) {
    await page.keyboard.insertText(c)
    await page.keyboard.press('Control+s')
    await page.locator('.filename[data-save-state="saved"]').waitFor()
    assert.equal(await page.locator('.problem').count(), 0)
    if (c === '甲') await page.getByText(/旧备份暂留/).waitFor()
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '开头甲乙')

  console.log('PASS new fingerprint after retained backup and subsequent edit')
}

async function metadata() {
  const folder = path.join(
    serial(),
    '带空格的目录 '.repeat(10).trim(),
    '资料册'.repeat(26),
    '长路径'.repeat(25),
  )
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, '保存时核对 🐋.md')
  const link = path.join(folder, '另一份链接.md')
  const stream = ':junmd-qa'
  fs.writeFileSync(file, '原件行尾\r\n')
  const created = fs.statSync(file).birthtimeMs
  let linked = false,
    named = false
  try {
    fs.linkSync(file, link)
    linked = true
    fs.writeFileSync(file + stream, '保存后保留')
    named = true
  } catch (e) {
    if (!['ENOTSUP', 'EPERM', 'EINVAL', 'ENOSYS'].includes(e.code)) throw e
  }
  const data = await rpc('read', { path: file })
  const text = data.text + '第二行\r\n'
  const round = await rpc('save', { ...data, path: file, text })
  const saved = await rpc('read', { path: file })
  assert.equal(saved.hash, round)
  assert.equal(read(file), text)
  assert.equal(fs.statSync(file).birthtimeMs, created)
  if (linked) assert.equal(read(link), '原件行尾\r\n')
  if (named) assert.equal(read(file + stream), '保存后保留')
  assert.equal(fs.readdirSync(folder).length, linked ? 2 : 1)
  console.log('PASS long path and creation time', file.length, { linked, named })
}

async function overlap(kind) {
  const local = '稿'.repeat(kind === 'move' ? 1200000 : 65000)
  const folder = serial()
  const file = path.join(folder, '并发.md')
  const outside = path.join(folder, '其他.md')
  const prior = file + '.prev'
  fs.writeFileSync(file, base)
  if (kind === 'move') fs.writeFileSync(outside, external)
  const data = await rpc('read', { path: file })
  let started = false,
    held,
    attempted = false,
    moved = false,
    unexpected
  // Only touch files in this isolated sample. A rival can move the old
  // name before verification or create a new file during replacement.
  const watcher = fs.watch(folder, (_, n) => {
    if (started || !n?.endsWith('.tmp')) return
    started = true
    try {
      if (kind === 'move') {
        fs.renameSync(file, prior)
        moved = true
        fs.renameSync(outside, file)
        attempted = true
        return
      }
      const until = performance.now() + 40
      while (performance.now() < until) {
        try {
          if (kind === 'lock') held = fs.openSync(path.join(folder, n), 'r')
          else fs.writeFileSync(file, external, { flag: 'wx' })
          attempted = true
          break
        } catch (e) {
          if (e.code !== 'EEXIST' && !busy.includes(e.code)) throw e
        }
      }
    } catch (e) {
      if (kind !== 'move' || !busy.includes(e.code)) unexpected = e
    }
  })
  let error = ''
  try {
    await rpc('save', { ...data, path: file, text: local })
  } catch (e) {
    error = e.message
  } finally {
    watcher.close()
    if (held !== undefined) fs.closeSync(held)
  }
  if (unexpected) throw unexpected
  const names = fs.readdirSync(folder)
  const current = fs.existsSync(file) && read(file)
  const count = (key) => progress.set(key, (progress.get(key) || 0) + 1)
  if (kind === 'move') {
    // The other editor may have finished before us, been blocked,
    // or moved our completed save. Its text must survive in every case.
    const retained = names.some((n) => {
      const p = path.join(folder, n)
      return fs.statSync(p).size === Buffer.byteLength(external) && read(p) === external
    })
    assert.ok(retained, 'external version lost during rename')
    if (moved) assert.equal(read(prior), error ? base : local)
    if (attempted) assert.equal(current, external)
    else assert.equal(read(outside), external)
    if (!error && !moved) assert.equal(current, local)
    count(attempted ? 'moved' : 'busy')
    return started
  }
  if (!attempted) {
    assert.equal(current, error ? base : local)
    return false
  }
  assert.ok(error, 'a concurrent write was reported as saved')
  if (kind === 'create') {
    assert.equal(current, external)
    const backup = names.find((n) => n.endsWith('.bak'))
    assert.ok(backup && error.includes(backup), 'report the actual backup path')
    assert.equal(read(path.join(folder, backup)), base)
    assert.equal(names.length, 2)
  } else {
    assert.equal(current, base)
    assert.deepEqual(names, ['并发.md'])
    await rpc('save', { ...data, path: file, text: '重试' })
    assert.equal(read(file), '重试')
  }
  count(kind)
  return true
}

try {
  await page.waitForFunction(() => document.querySelector('#app')?.textContent)
  await metadata()
  for (const kind of ['create', 'move', 'lock']) {
    let hits = 0
    const need = stress ? (kind === 'move' ? 36 : kind === 'create' ? 24 : 6) : kind === 'move' ? 3 : 1
    for (let i = 0; i < need + 9 && hits < need; i++) if (await overlap(kind)) hits++
    assert.equal(hits, need, 'exercise ' + kind + ' during an actual save')
  }
  console.log(
    'PASS overlapping renames, exclusive creation, rollback and retry',
    Object.fromEntries(progress),
  )
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-File',
      fileURLToPath(new URL('./saveCommit.ps1', import.meta.url)),
      '-Exe',
      path.resolve(process.env.JUNMD_TEST_EXE || '.build/app/JunMD.exe'),
      '-Sample',
      serial(),
    ],
    { stdio: 'inherit', windowsHide: true },
  )
  await retainedBackup()
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
