// A deliberately older test client using the real public key, network and release.
// It cannot install anything. Exercise the full UI up to the native launch boundary.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import { previousClient } from './previousClient.mjs'

const { version, notes } = JSON.parse(fs.readFileSync('installer/changes.json'))
const dir = fs.mkdtempSync(path.join(root, 'download-'))
const file = path.join(dir, '公开下载测试.md')
fs.writeFileSync(file, '本地样稿')
fs.cpSync('.build/app', path.join(dir, 'app'), { recursive: true })
const source = fs
  .readFileSync('desktop/OfficialUpdates.cs', 'utf8')
  .replace(
    /static bool Installed\(\)[\s\S]*?static string Fetch/,
    'static bool Installed() { return true; }\n    static string Fetch',
  )
  .replace(
    /public static void Start\(string version\)[\s\S]*$/,
    'public static void Start(string version) { throw new IOException("隔离测试已阻止安装"); }\n}\n}',
  )
assert.ok(source.includes('隔离测试已阻止安装') && !source.includes('Process.Start('))
process.env.JUNMD_TEST_EXE = previousClient(dir, source, 'desktop/UpdateKey.xml')
const { page, quit, shot } = await launch([file], path.basename(dir) + '/profile')
try {
  const notice = page.locator('.updateNotice')
  await notice.getByText('JunMD ' + version + ' 可用').waitFor({ timeout: 30000 })
  assert.equal(await notice.locator('.releaseNotes').innerText(), notes)
  await shot('offer-' + version)
  await notice.getByRole('button', { name: '立即更新' }).click()
  await page.getByText('隔离测试已阻止安装', { exact: true }).waitFor({ timeout: 145000 })
  const cache = path.join(dir, 'profile', 'Updates')
  const files = fs.readdirSync(cache)
  assert.equal(files.length, 1)
  const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const digest = hash(path.join(cache, files[0]))
  assert.equal(digest, hash(path.join('发行', 'JunMD-Setup-' + version + '-x64.exe')))
  console.log(
    'PASS automatic desktop notification, real verified download, blocked test handoff',
    version,
    digest,
  )
} finally {
  await quit()
}
