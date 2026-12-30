import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, root } from './driver.mjs'
import { previousClient } from './previousClient.mjs'

// Run the real update handoff with an isolated AppId and a disposable publisher.
// Only the test copy of the previous client reads its HTTP responses from disk.
const dir = fs.mkdtempSync(path.join(root, 'installer-')),
  name = path.basename(dir)
const profile = path.join(dir, 'data'),
  out = path.join(dir, 'app')
const { version } = JSON.parse(fs.readFileSync('package.json'))
const asset = path.join(dir, 'JunMD-Setup-' + version + '-x64.exe')
const feed = path.join(profile, 'feed.json')
const run = (exe, args) => execFileSync(exe, args, { windowsHide: true, stdio: 'inherit', timeout: 60000 })
const silent = ['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES']
const file = path.join(dir, '正文.md')
fs.writeFileSync(file, '保留批注')
fs.mkdirSync(profile)
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = publicKey.export({ format: 'jwk' })
const b64 = (n) => Buffer.from(n, 'base64url').toString('base64')
fs.writeFileSync(
  path.join(dir, 'key.xml'),
  '<RSAKeyValue><Modulus>' + b64(jwk.n) + '</Modulus><Exponent>' + b64(jwk.e) + '</Exponent></RSAKeyValue>',
)
run(process.execPath, ['installer/build.mjs', name, version])
const sha256 = createHash('sha256').update(fs.readFileSync(asset)).digest('hex')
const data = Buffer.from(JSON.stringify({ version, sha256, notes: '更新验证', app: 'JunMD.Windows.x64' }))
const envelope = {
  version,
  sha256,
  payload: data.toString('base64'),
  signature: sign('sha256', data, privateKey).toString('base64'),
}
const code = fs
  .readFileSync('desktop/OfficialUpdates.cs', 'utf8')
  .replace('JunMD.Desktop.x64_is1', 'JunMD.' + name + '_is1')
  .replace(
    /static string OfficialFeed\(\)[\s\S]*?static Map Verified/,
    'static string OfficialFeed(){ return File.ReadAllText(Path.Combine(Disk.Home,"feed.json")); }\n    static Map Verified',
  )
  .replace(
    /static byte\[\] Download\(string version\)[\s\S]*?static readonly object Gate/,
    'static byte[] Download(string version){ return File.ReadAllBytes(Path.Combine(Disk.Home,"asset.exe")); }\n    static readonly object Gate',
  )
  .replace('/SILENT /NORESTART', '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART')
assert.ok(code.includes('asset.exe') && code.includes('feed.json') && code.includes(name + '_is1'))
run(asset, silent)
const stateFile = path.join(profile, 'workspace.json')
let app, restarted, record
try {
  const exe = previousClient(dir, code, path.join(dir, 'key.xml'))
  fs.writeFileSync(feed, JSON.stringify({ ...envelope, signature: Buffer.alloc(256).toString('base64') }))
  process.env.JUNMD_TEST_EXE = exe
  app = await launch([file], name + '/data', { tour: true })
  await app.page.waitForSelector('.paper.read')
  await assert.rejects(app.rpc('updates'), /签名无效/)
  fs.writeFileSync(feed, JSON.stringify(envelope))
  const offer = await app.rpc('updates')
  assert.equal(offer.canInstall, true)
  assert.equal(offer.version, version)
  await assert.rejects(app.rpc('prepareUpdate', { version: '1.5.28' }), /版本已变化/)
  fs.writeFileSync(path.join(profile, 'asset.exe'), 'wrong file')
  await assert.rejects(app.rpc('prepareUpdate', { version }), /校验失败/)
  fs.copyFileSync(asset, path.join(profile, 'asset.exe'))
  await app.rpc('prepareUpdate', { version })
  const cache = path.join(profile, 'Updates')
  fs.appendFileSync(path.join(cache, fs.readdirSync(cache)[0]), 'tamper')
  await assert.rejects(app.rpc('installUpdate', { version }), /已变化/)
  console.log('PASS rejects forged manifest, stale version and changed download before/after staging')
  // Wait for the debounced first save before shutting down the simulated old client.
  const saved = () =>
    fs.existsSync(stateFile) &&
    Object.values(JSON.parse(fs.readFileSync(stateFile)).records).some((m) => m.path === file)
  for (let i = 0; i < 100 && !saved(); i++) await delay(50)
  assert.ok(saved(), 'first workspace snapshot contains the opened document')
  await app.quit()
  await delay(300)
  const state = JSON.parse(fs.readFileSync(stateFile))
  state.prefs.theme = 'warm'
  record = Object.values(state.records).find((m) => m.path === file)
  record.notes = [
    {
      id: 'n',
      kind: 'pen',
      quote: '保留批注',
      memo: '旧批注',
      at: 0,
      before: '',
      after: '',
      tags: [],
      color: '#ffcf46',
    },
  ]
  fs.writeFileSync(stateFile, JSON.stringify(state))
  app = await launch([], name + '/data', { tour: true })
  const page = app.page
  await page.waitForSelector('.updateNotice', { timeout: 8000 })
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const g = canvas.getContext('2d')
    g.fillStyle = '#21756e'
    g.fillRect(16, 16, 224, 224)
    return canvas.toDataURL()
  })
  const { appIcon } = await app.rpc('setAppIcon', { png })
  const iconPath = path.join(
    profile,
    'app-icon-' + fs.readFileSync(path.join(profile, 'app-icon.id'), 'ascii') + '.ico',
  )
  const icon = fs.readFileSync(iconPath)
  await page.keyboard.press('Control+/')
  await page.waitForSelector('.writer')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('与正文')
  await page.locator('.updateNotice').getByRole('button', { name: '立即更新' }).click()
  for (let i = 0; i < 80 && app.child.exitCode === null; i++) await delay(100)
  if (app.child.exitCode === null) throw Error(await page.locator('body').innerText())
  assert.equal(fs.readFileSync(file, 'utf8'), '保留批注与正文')
  restarted = await app.reconnect()
  assert.ok(restarted, 'the isolated installer must restart JunMD')
  const context = restarted.contexts()[0]
  const next = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 7000 }))
  await next.waitForSelector('.paper.read mark[data-note]', { timeout: 7000 })
  assert.equal(await next.evaluate(() => document.documentElement.dataset.theme), 'warm')
  assert.equal(await next.locator('mark.pen[data-note="n"]').innerText(), '保留批注与正文')
  const changes = next.getByRole('dialog', { name: 'JunMD 已更新' })
  await changes.waitFor({ timeout: 4000 })
  assert.match(await changes.innerText(), /1\.5\.29/)
  assert.equal(await changes.locator('.releaseRow h2').last().innerText(), '1.5.30')
  await changes.getByText('知道了').click()
  await next.locator('.tourWindow[data-step="drop"]').waitFor()
  await next.getByText('退出引导', { exact: true }).click()
  await next.getByRole('button', { name: '设置中心', exact: true }).first().click()
  assert.equal(await next.getByAltText('当前应用图标').getAttribute('src'), appIcon)
  assert(icon.equals(fs.readFileSync(iconPath)))
  console.log('PASS automatic update preserved the custom app icon and reloaded the preview')
  await next.getByRole('tab', { name: '关于与更新' }).click()
  await next.getByText('JunMD ' + version, { exact: true }).waitFor({ timeout: 3000 })
  assert.equal(fs.readFileSync(path.join(out, 'install-source.txt'), 'utf8'), dir)
} finally {
  if (restarted) {
    await restarted
      .contexts()[0]
      .pages()[0]
      .evaluate(() => chrome.webview.postMessage({ id: 0, op: 'exit' }))
      .catch(() => {})
    await restarted.close().catch(() => {})
  }
  if (app) await app.quit()
  await delay(1300)
  run(path.join(out, 'unins000.exe'), silent)
}
// Only inspect the durable state when the restarted app can no longer replace workspace.json.
const saved = JSON.parse(fs.readFileSync(stateFile))
assert.equal(saved.records[record.id].notes[0].memo, '旧批注')
assert.equal(saved.records[record.id].notes[0].quote, '保留批注与正文')
assert.equal(saved.prefs.theme, 'warm')
assert.equal(fs.readFileSync(file, 'utf8'), '保留批注与正文')
console.log(
  'PASS verified upgrade, automatic restart, release delta from last use, latest text, annotation, preferences and source folder',
  version,
)
