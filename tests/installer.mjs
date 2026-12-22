import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const dir = fs.mkdtempSync(path.join(root, 'installer-'))
const name = path.basename(dir)
const out = path.join(dir, 'app'),
  profile = path.join(dir, 'data')
const identity = 'JunMD.' + name
const settings = path.join(profile, 'workspace.json')
const appPath = path.join(out, 'JunMD.exe')
const shortcut = path.join(dir, 'desktop', 'JunMD.lnk')
const start = path.join(dir, 'start', 'JunMD.lnk')
const appKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + identity + '_is1'
const key = 'HKCU:\\Software\\' + identity
const ps = (cmd) =>
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop';" + cmd,
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim()
const build = (version) => {
  execFileSync(process.execPath, ['installer/build.mjs', name, version], { stdio: 'inherit' })
  return path.join(dir, 'JunMD-Setup-' + version + '-x64.exe')
}
const run = (exe, log, ...args) =>
  execFileSync(
    exe,
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LOG=' + path.join(dir, log + '.log'), ...args],
    { windowsHide: true, timeout: 30000 },
  )
const remove = async (clear = false, folder = out) => {
  const uninstaller = path.join(folder, 'unins000.exe')
  run(uninstaller, 'uninstall-' + clear, ...(clear ? ['/ClearTestData=1'] : []))
  for (let i = 0; i < 40 && fs.existsSync(uninstaller); i++) await delay(150)
  for (const file of [uninstaller, shortcut, start, path.join(folder, 'JunMD.exe')])
    assert(!fs.existsSync(file), file)
  assert.equal(ps("Test-Path '" + key + "';Test-Path '" + appKey + "'"), 'False\r\nFalse')
}
const file = path.join(dir, '样例 文档.md')
fs.writeFileSync(file, '# 安装升级\n\n保留摘录')
fs.mkdirSync(profile)
const older = build('1.0.9')
const { version, author } = JSON.parse(fs.readFileSync('package.json'))
const setup = build(version)
if (process.argv.includes('--release')) {
  // The test build redirects the registry and paths. Inno 6.4.3 puts the
  // application's solid file stream before the per-build setup metadata.
  const stream = (file) => {
    const bytes = fs.readFileSync(file)
    const begin = bytes.indexOf('zlb\x1a')
    const end = bytes.lastIndexOf('Inno Setup Setup Data (6.4.3)')
    assert(begin > 0 && end > begin)
    return bytes.subarray(begin, end)
  }
  const dist = path.resolve(
    process.argv[process.argv.indexOf('--release') + 1] || '发行',
    path.basename(setup),
  )
  const production = stream(dist)
  assert(production.equals(stream(setup)), 'Release payload differs from the tested installer')
  const icon = fs.readFileSync('design-system/junmd/logo/JunMD.ico')
  const programs = [dist, '.build/app/JunMD.exe'].map((file) => fs.readFileSync(file))
  const sizes = [256, 128, 96, 64, 48, 40, 32, 24, 20, 16]
  assert.equal(icon.readUInt16LE(4), sizes.length)
  for (const [index, size] of sizes.entries()) {
    const entry = 6 + index * 16
    const offset = icon.readUInt32LE(entry + 12)
    const frame = icon.subarray(offset, offset + icon.readUInt32LE(entry + 8))
    assert.equal(frame.readUInt32BE(16), size)
    assert.equal(frame.readUInt32BE(20), size)
    assert(
      programs.every((exe) => exe.includes(frame)),
      'Missing JunMD icon frame ' + size,
    )
    if (size === 256) assert(frame.equals(fs.readFileSync('.build/app/ui/mark.png')))
  }
  console.log('PASS release installer, executable and WebView use the approved icon', sizes)
  assert.equal(ps("(Get-Item -LiteralPath '" + dist + "').VersionInfo.CompanyName.Trim()"), author)
  assert.equal(ps("(Get-Item -LiteralPath '" + dist + "').VersionInfo.ProductVersion.Trim()"), version)
  console.log(
    'PASS production and isolated installer have identical compressed file streams',
    production.length,
  )
}
const custom = path.join(dir, '朋友的 自选目录')
fs.mkdirSync(custom)
const privateFile = path.join(custom, '使用说明.md')
fs.writeFileSync(privateFile, '我自己的文档')
assert.throws(
  () => run(setup, 'nonempty', '/DIR=' + custom),
  (e) => e.status === 7,
)
assert.deepEqual(fs.readdirSync(custom), ['使用说明.md'])
assert.equal(fs.readFileSync(privateFile, 'utf8'), '我自己的文档')
assert(!fs.existsSync(shortcut))
console.log('PASS unrelated nonempty directory refused before changing files')
run(older, 'first')
const managed = path.join(out, 'UserData', 'Home', '保留原稿.md')
assert(!fs.existsSync(path.join(out, 'UserData')))
fs.mkdirSync(path.dirname(managed), { recursive: true })
fs.writeFileSync(managed, '原文不会被安装包替换')
const versions = path.join(profile, 'used-versions')
assert(!fs.existsSync(versions))
assert(fs.existsSync(shortcut) && fs.existsSync(start))
for (const link of [shortcut, start]) {
  const [target, location] = ps(
    "$link=(New-Object -ComObject WScript.Shell).CreateShortcut('" +
      link +
      "');$link.TargetPath;$link.IconLocation",
  ).split(/\r?\n/)
  assert.equal(target, appPath)
  assert.equal(location?.split(',')[0] || target, appPath)
}
const regCheck = String.raw`$base='${key}';$cmd='"${appPath}" "%1"'
$icon='${appPath},0'
if((Get-Item ($base+'\Classes\JunMD.Markdown\DefaultIcon')).GetValue('') -ne $icon){throw 'File icon'}
if((Get-Item ($base+'\JunMD\Capabilities')).GetValue('ApplicationIcon') -ne $icon){throw 'Application icon'}
foreach($ext in '.md','.markdown','.mdown','.mkd','.mdx'){
  if((Get-Item ($base+'\Classes\SystemFileAssociations\'+$ext+'\shell\JunMD')).GetValue('Icon') -ne $icon){throw 'Menu icon'}
  if((Get-Item ($base+'\Classes\SystemFileAssociations\'+$ext+'\shell\JunMD\command')).GetValue('') -ne $cmd){throw 'Invalid verb'}
  if((Get-Item ($base+'\Classes\'+$ext+'\OpenWithProgids')).GetValueNames() -notcontains 'JunMD.Markdown'){throw 'Missing OpenWith'}
  if((Get-Item ($base+'\JunMD\Capabilities\FileAssociations')).GetValue($ext) -ne 'JunMD.Markdown'){throw 'Missing Capabilities'}
}
if((Get-Item ($base+'\Classes\JunMD.Markdown\shell\open\command')).GetValue('') -ne $cmd){throw 'Invalid open'}
if(!(Get-Item ($base+'\RegisteredApplications')).GetValue('JunMD')){throw 'Missing RegisteredApplications'}
(Get-ItemProperty '${appKey}').DisplayVersion`
assert.equal(ps(regCheck), '1.0.9')
console.log('PASS installer, shortcuts and all five shell associations')
const workspace = {
  version: 1,
  localUpdates: true,
  active: 'p',
  records: {
    d: {
      id: 'd',
      name: path.basename(file),
      path: file,
      tags: ['历史'],
      assets: [],
      notes: [
        {
          id: 'n',
          kind: 'memo',
          color: '#ffcf46',
          memo: '我的旧批注',
          quote: '保留摘录',
          at: 4,
          before: '安装升级',
          after: '',
          tags: [],
        },
      ],
    },
  },
  tree: [{ id: 'db', name: '资料库', children: [{ id: 'a', name: '', doc: 'd', children: [] }] }],
  layout: {
    pane: {
      id: 'p',
      doc: 'd',
      mode: 'note',
      spot: { offset: 0, y: 0, dy: 0, ratio: 0 },
      fold: [],
      width: 210,
      outline: true,
      side: 'right',
      past: [],
      future: [],
      memory: {},
    },
  },
  prefs: { theme: 'warm' },
  started: true,
  library: true,
  outer: true,
  side: 'left',
  width: 220,
  unsaved: {},
}
fs.writeFileSync(settings, JSON.stringify(workspace))
const draft = path.join(profile, 'Drafts', 'img', 'jun-' + 'a'.repeat(32) + '.png')
fs.mkdirSync(path.dirname(draft), { recursive: true })
fs.writeFileSync(draft, 'personal draft test')
const iconRecord = path.join(profile, 'app-icon.id')
const icon = path.join(profile, 'app-icon-0123456789ABCDEF.ico')
const originalIcon = fs.readFileSync('.build/icon.ico')
fs.writeFileSync(icon, originalIcon)
fs.writeFileSync(iconRecord, '0123456789ABCDEF')
const checkIcon = () => {
  assert(fs.readFileSync(icon).equals(originalIcon))
  for (const link of [shortcut, start]) {
    const location = ps("(New-Object -ComObject WScript.Shell).CreateShortcut('" + link + "').IconLocation")
    assert.equal(location.split(',')[0], icon)
  }
}
run(setup, 'upgrade')
checkIcon()
assert.equal(fs.readFileSync(versions, 'utf8').trim(), '1.0.9')
run(setup, 'upgrade-before-first-launch')
assert.equal(fs.readFileSync(managed, 'utf8'), '原文不会被安装包替换')
checkIcon()
console.log('PASS repeated upgrades keep the profile icon on both shortcuts')
assert.equal(fs.readFileSync(versions, 'utf8').trim(), '1.0.9')
assert.equal(ps(regCheck), version)
assert.equal(ps("(Get-ItemProperty '" + appKey + "').Publisher"), author)
assert.equal(ps("(Get-Item -LiteralPath '" + appPath + "').VersionInfo.CompanyName"), author)
assert.equal(ps("(Get-Item -LiteralPath '" + appPath + "').VersionInfo.FileVersion"), version + '.0')
assert.equal(ps("(New-Object -ComObject WScript.Shell).CreateShortcut('" + start + "').TargetPath"), appPath)
const source = path.resolve('.build/app')
const payload = fs
  .readdirSync(source, { recursive: true })
  .filter((rel) => !/^UserData([\\/]|$)/i.test(rel))
  .filter((rel) => fs.statSync(path.join(source, rel)).isFile())
for (const rel of payload)
  assert(fs.readFileSync(path.join(source, rel)).equals(fs.readFileSync(path.join(out, rel))), rel)
assert(
  !payload.some((rel) => /(^|[\\/])(node\.exe|workspace\.json|node_modules)([\\/]|$)|\.node$/i.test(rel)),
)
console.log('PASS author, start entry and installed package file comparisons', payload.length)
assert.deepEqual(JSON.parse(fs.readFileSync(settings)), workspace)
assert(fs.existsSync(draft))
process.env.JUNMD_TEST_EXE = appPath
const app = await launch([], name + '/data', { tour: true })
const tourRecord = path.join(profile, 'tour-version')
try {
  await app.page.waitForSelector('.paper.read mark[data-note]')
  const changes = app.page.getByRole('dialog', { name: 'JunMD 已更新' })
  await changes.waitFor()
  assert.match(await changes.innerText(), /1\.0\.9/)
  assert.equal(await changes.locator('.releaseRow h2').last().innerText(), '1.1.0')
  await changes.getByText('知道了').click()
  await app.page.locator('.tourWindow[data-step="drop"]').waitFor()
  await app.page.getByText('退出引导', { exact: true }).click()
  assert.equal(fs.readFileSync(tourRecord, 'utf8'), version)
  assert.equal(await app.page.locator('mark.pen').count(), 1)
  assert.equal(await app.page.locator('.treeRow').count(), 3)
  await app.page.locator('mark').first().click()
  assert.equal(await app.page.locator('.bubble textarea').inputValue(), '我的旧批注')
  assert.equal(await app.page.evaluate(() => document.documentElement.dataset.theme), 'warm')
  assert.equal((await app.rpc('updates', { local: true })).target, '')
  const next = build('9.8.7')
  const result = await app.rpc('updates', { local: true })
  assert.equal(result.target, next)
  assert.equal(result.version, '9.8.7')
  await assert.rejects(app.rpc('updates', { feed: 'http://invalid.local/test' }))
  await app.page.getByRole('button', { name: '设置中心', exact: true }).click()
  await app.page.getByRole('tab', { name: '关于与更新' }).click()
  await app.page.getByText('定位新版安装包').waitFor()
  await app.page.getByText('软件作者 · ' + author).waitFor()
  console.log('PASS in-place upgrade, old workspace and notes, update discovery, HTTP rejected')
} finally {
  await app.quit()
}
const reopened = await launch([], name + '/data', { tour: true })
try {
  await reopened.page.waitForSelector('.hasUpdate', { timeout: 8000 })
  assert.equal(await reopened.page.locator('.releaseTitle').count(), 0)
  assert.equal(await reopened.page.locator('.tourWindow').count(), 0)
  assert.deepEqual(fs.readFileSync(versions, 'utf8').trim().split(/\r?\n/), [version, '1.0.9'])
  console.log('PASS automatic update notification after launch')
} finally {
  await reopened.quit()
}
await delay(1600)
await remove()
assert.equal(fs.readFileSync(managed, 'utf8'), '原文不会被安装包替换')
run(setup, 'reinstall-with-user-files', '/DIR=' + out)
await remove()
assert.equal(fs.readFileSync(managed, 'utf8'), '原文不会被安装包替换')
assert(fs.readFileSync(icon).equals(originalIcon))
assert(fs.existsSync(versions))
assert(fs.existsSync(tourRecord))
assert(fs.existsSync(settings) && fs.existsSync(draft) && fs.existsSync(file))
console.log('PASS keep-data uninstall')
const empty = path.join(custom, 'JunMD 安装位置')
fs.mkdirSync(empty)
run(setup, 'reinstall', '/DIR=' + empty)
checkIcon()
assert.equal(
  ps("(New-Object -ComObject WScript.Shell).CreateShortcut('" + shortcut + "').TargetPath"),
  path.join(empty, 'JunMD.exe'),
)
assert.equal(fs.readFileSync(path.join(empty, 'install-source.txt'), 'utf8'), dir)
console.log('PASS custom empty path including Chinese characters and spaces')
const clean = path.join(dir, '首次启动')
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-File',
    'tests/installedLaunch.ps1',
    '-App',
    path.join(empty, 'JunMD.exe'),
    '-Profile',
    clean,
    '-Sample',
    file,
  ],
  { stdio: 'inherit', windowsHide: true, timeout: 45000 },
)
const opened = JSON.parse(fs.readFileSync(path.join(clean, 'workspace.json')))
assert.equal(opened.records[opened.layout.pane.doc].path, file)
assert.deepEqual(opened.unsaved, {})
assert(fs.existsSync(settings) && fs.existsSync(draft))
const keep = path.join(empty, 'UserData', 'Home', '保留文档.md')
fs.mkdirSync(path.dirname(keep), { recursive: true })
fs.writeFileSync(keep, '原件')
await remove(true, empty)
assert.equal(fs.readFileSync(keep, 'utf8'), '原件')
assert(!fs.existsSync(icon) && !fs.existsSync(iconRecord))
assert(!fs.existsSync(versions))
assert(!fs.existsSync(tourRecord))
assert.equal(fs.readFileSync(privateFile, 'utf8'), '我自己的文档')
assert(!fs.existsSync(settings) && !fs.existsSync(draft) && !fs.existsSync(path.join(profile, 'WebView')))
assert.equal(fs.readFileSync(file, 'utf8'), '# 安装升级\n\n保留摘录')
console.log('PASS reinstall, opt-in purge and original survives')
