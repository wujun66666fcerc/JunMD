import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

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
