import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { lockSample, readCheckpoint } from './fileLock.mjs'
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
  const draft = () => Object.values(JSON.parse(readCheckpoint(workspace)).unsaved)[0]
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
    const release = await lockSample(target)
    try {
      await run(release)
    } finally {
      await release()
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
    assert.throws(() => readCheckpoint(sample), { code: 'EBUSY' })
  }, sample)
  assert.equal(fs.readFileSync(sample, 'utf8'), '新的')
  await assert.rejects(rewriteSample(path.join(dir, '不应创建.md'), '新的'), { code: 'ENOENT' })
  const missing = path.join(dir, '尚未发布.json')
  fs.writeFileSync(missing + '.bak', '{"version":1}')
  assert.throws(() => readCheckpoint(missing), { code: 'ENOENT' })
  fs.writeFileSync(missing, '{')
  assert.throws(() => JSON.parse(readCheckpoint(missing)), SyntaxError)
  console.log('PASS checkpoint reads expose persistent locks, missing files and invalid contents')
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
  const snapshot = JSON.parse(readCheckpoint(workspace))
  await locked(async (release) => {
    const writes = Promise.all(
      [1, 2, 3].map((seq) => rpc('state', { json: JSON.stringify({ ...snapshot, seq }) })),
    )
    // The page can be replaced with all three writes in flight.
    const boot = await rpc('boot')
    assert.equal(boot.pendingWorkspace, true)
    assert.equal(JSON.parse(boot.state).seq, 3)
    await delay(110)
    release()
    await writes
    assert.equal((await rpc('boot')).pendingWorkspace, false)
    assert.equal(JSON.parse(readCheckpoint(workspace)).seq, 3)
    console.log('PASS workspace lock preserves write order')
  }, workspace)
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
