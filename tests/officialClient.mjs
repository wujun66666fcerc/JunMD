import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

// Exercise the desktop entry assembly's actual .NET defaults, not the shell's TLS configuration.
const dir = fs.mkdtempSync(path.join(root, 'official-'))
const file = path.join(dir, '公开版本检查.md')
const { version } = JSON.parse(fs.readFileSync('package.json'))
fs.writeFileSync(file, '本地样稿')
delete process.env.JUNMD_TEST_EXE
const { page, rpc, quit, shot, errors } = await launch([file], path.basename(dir) + '/profile')
try {
  await page.waitForSelector('.read')
  const offer = await rpc('updates')
  assert.equal(offer.official, true)
  assert.equal(offer.target, '')
  if (process.argv.includes('--published')) assert.equal(offer.version, version)
  await page.getByRole('button', { name: '设置中心', exact: true }).first().click()
  await page.getByRole('tab', { name: '关于与更新' }).click()
  await page.getByText('JunMD ' + version, { exact: true }).waitFor()
  await page.getByText('已是最新版本', { exact: true }).waitFor({ timeout: 25000 })
  await shot('published-' + version)
  assert.deepEqual(errors, [])
  console.log('PASS real desktop HTTPS, verified official manifest, client', version, 'feed', offer.version)
} finally {
  await quit()
}
