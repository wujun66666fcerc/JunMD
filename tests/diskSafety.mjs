import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { launch, rewriteSample, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'disk-safety-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '撤销.md')
const workspace = path.join(root, profile, 'workspace.json')
const base = '甲乙丙'
fs.writeFileSync(file, base)
const { page, quit, delay, rpc } = await launch([file], profile)
const failures = []
const check = (name, ok) => {
  if (!ok) failures.push(name)
  console.log(ok ? 'PASS' : 'FAIL', name)
}
try {
  await page.waitForSelector('.read')
  await page.keyboard.press('Control+/')
  await page.waitForSelector('.writer')
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'save') return send(m)
      window.releaseSave = () => send(m)
      chrome.webview.postMessage = send
    }
  })
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('多写')
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => !!window.releaseSave)
  await page.keyboard.press('Control+z')
  await delay(800)
  const draft = () => Object.values(JSON.parse(fs.readFileSync(workspace, 'utf8')).unsaved)[0]
  check('pending undo snapshot', draft()?.text === base)
  await page.evaluate(() => window.releaseSave())
  await page.waitForSelector('.filename[data-save-state="unsaved"]')
  check(
    'recovery after first write',
    draft()?.text === base && fs.readFileSync(file, 'utf8') === base + '多写',
  )
  await page.waitForSelector('.filename[data-save-state="saved"]', { timeout: 5000 })
  assert.equal(fs.readFileSync(file, 'utf8'), base)
  await delay(650)
  assert.equal(draft(), undefined)
  // A scanner can hold the document briefly, or keep it locked across saves.
  const locked = async (run, target = file) => {
    const holder = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        '$f=[IO.File]::Open($env:JUNMD_LOCK_SAMPLE,"Open","Read","None"); try { [Console]::WriteLine("ready"); [Console]::ReadLine() } finally { $f.Dispose() }',
      ],
      { windowsHide: true, env: { ...process.env, JUNMD_LOCK_SAMPLE: target } },
    )
    const done = once(holder, 'exit')
    try {
      await Promise.race([
        once(holder.stdout, 'data'),
        done.then(() => {
          throw Error('lock failed')
        }),
      ])
      await run(() => holder.stdin.end('\n'))
    } finally {
      if (!holder.stdin.writableEnded) holder.stdin.end('\n')
      await done
    }
  }
  // A second editor can race the reader. Only retry opening an existing
  // sample, never retry after starting to write or mask a persistent lock.
  const sample = path.join(dir, '外部改写.md')
  const at = Date.now() - 1234
  fs.writeFileSync(sample, '较长的原件')
  await locked(async (release) => {
    await Promise.all([delay(60).then(release), rewriteSample(sample, '新的', at)])
  }, sample)
  assert.equal(fs.readFileSync(sample, 'utf8'), '新的')
  assert.equal(Math.round(fs.statSync(sample).mtimeMs), at)
  await locked(async () => {
    await assert.rejects(rewriteSample(sample, '覆盖'), { code: 'EBUSY' })
  }, sample)
  assert.equal(fs.readFileSync(sample, 'utf8'), '新的')
  await assert.rejects(rewriteSample(path.join(dir, '不应创建.md'), '新的'), { code: 'ENOENT' })
  console.log('PASS simulated writer tolerates brief sharing violations only, including timestamped writes')
  const prior = await rpc('read', { path: file })
  await locked(async (release) => {
    const saving = rpc('save', { ...prior, path: file, text: base }).catch((e) => e.message)
    await delay(110)
    release()
    check('short sharing violation retries the original checked write', (await saving) === prior.hash)
  })
  await locked(async () => {
    const msg = await rpc('save', { ...prior, path: file, text: '未保存' }).then(
      () => '',
      (e) => e.message,
    )
    console.log('persistent lock', msg)
    check('persistent lock identifies the file and explains retry', /撤销.md/.test(msg) && /重试/.test(msg))
  })
  assert.equal(fs.readFileSync(file, 'utf8'), base)
  const snapshot = JSON.parse(fs.readFileSync(workspace, 'utf8'))
  await locked(async (release) => {
    const writes = Promise.all(
      [1, 2, 3].map((seq) => rpc('state', { json: JSON.stringify({ ...snapshot, seq }) })),
    )
    await delay(110)
    release()
    await writes
    assert.equal(JSON.parse(fs.readFileSync(workspace, 'utf8')).seq, 3)
    console.log('PASS workspace lock preserves write order')
  }, workspace)
  for (const [encoding, hex, add] of [
    ['utf-8', '41', '42'],
    ['bom', 'efbbbfefbbbf41', '42'],
    ['utf-16', 'fffe4100', '4200'],
    ['utf-16BE', 'feff0041', '0042'],
    ['utf-32', 'fffe000041000000', '42000000'],
    ['utf-32BE', '0000feff00000041', '00000042'],
  ]) {
    const dest = path.join(dir, encoding + '.md')
    fs.writeFileSync(dest, Buffer.from(hex, 'hex'))
    try {
      const data = await rpc('read', { path: dest })
      await rpc('save', { ...data, path: dest, text: data.text + 'B' })
      check(
        encoding,
        data.encoding === encoding &&
          data.text === (encoding === 'bom' ? '\ufeffA' : 'A') &&
          fs.readFileSync(dest).toString('hex') === hex + add,
      )
    } catch {
      check(encoding, false)
    }
  }
  for (const hex of ['efbbbf41e282', 'fffe4100ff', 'feffd800', '0000feff0000']) {
    const dest = path.join(dir, '残缺.md')
    fs.writeFileSync(dest, Buffer.from(hex, 'hex'))
    check(
      'reject invalid ' + hex,
      await rpc('read', { path: dest }).then(
        () => false,
        () => true,
      ),
    )
  }
  // Simulate an editor which moves the previous version aside before publishing its new file.
  const target = path.join(dir, '并发.md'),
    external = path.join(dir, '其他.md')
  fs.writeFileSync(target, 'base')
  fs.writeFileSync(external, '外部')
  const data = await rpc('read', { path: target })
  let moved = false
  const watcher = fs.watch(dir, (_event, n) => {
    if (moved || !n?.endsWith('.tmp') || !fs.existsSync(path.join(dir, n))) return
    fs.renameSync(target, target + '.prev')
    fs.renameSync(external, target)
    moved = true
  })
  let result
  try {
    result = await rpc('save', { ...data, path: target, text: 'a'.repeat(4000000) }).then(
      () => '',
      (e) => e.message,
    )
  } finally {
    watcher.close()
  }
  assert.ok(moved, 'failed to exercise the controlled file swap')
  check(
    'external version retained',
    !!result &&
      fs.readdirSync(dir).some((n) => {
        const f = path.join(dir, n)
        return fs.statSync(f).isFile() && fs.statSync(f).size === 6 && fs.readFileSync(f, 'utf8') === '外部'
      }),
  )
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
