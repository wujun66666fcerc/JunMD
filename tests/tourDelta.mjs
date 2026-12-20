import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'
import { launch, root } from './driver.mjs'

// Exercise the actual host, startup order and frame with a hypothetical
// history. Keep the real package and release catalogue completely untouched.
const dir = fs.mkdtempSync(path.join(root, 'tour-delta-'))
const out = path.join(dir, 'app')
fs.cpSync('.build/app', out, { recursive: true })
const { version } = JSON.parse(fs.readFileSync('package.json'))
await build({
  entryPoints: ['src/main.tsx'],
  outdir: path.join(out, 'ui'),
  bundle: true,
  format: 'esm',
  splitting: true,
  target: 'chrome120',
  minify: true,
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  define: { 'process.env.NODE_ENV': '"production"', __LANGUAGE_ICONS__: '{}' },
  plugins: [
    {
      name: 'teaching-history',
      setup(b) {
        b.onLoad({ filter: /tourSteps\.ts$/ }, ({ path: file }) => ({
          loader: 'ts',
          contents:
            fs.readFileSync(file, 'utf8') +
            "\nfor(const row of lessons)row.version=['copy','paste','result'].includes(row.step)?'1.7.19':'1.7.17'\n",
        }))
      },
    },
  ],
})
process.env.JUNMD_TEST_EXE = path.join(out, 'JunMD.exe')
async function check(previous, expected) {
  const profile = path.join(dir, previous)
  fs.mkdirSync(profile)
  const marker = path.join(profile, 'tour-version')
  fs.writeFileSync(marker, previous)
  fs.writeFileSync(path.join(profile, 'used-versions'), previous)
  const app = await launch([], path.relative(root, profile), { tour: true })
  const { page, delay } = app
  try {
    const step = (id) => page.locator('.tourWindow[data-step="' + id + '"]').waitFor()
    const dialog = page.getByRole('dialog', { name: 'JunMD 已更新' })
    await dialog.waitFor()
    assert.equal(fs.readFileSync(marker, 'utf8'), previous)
    await dialog.getByText('知道了').click()
    if (expected) {
      await step('copy')
      const frame = page.frameLocator('iframe')
      await frame.locator('.paper .photo img').waitFor()
      assert.equal(await page.getByText('新增引导', { exact: true }).count(), 1)
      await frame.getByText('选中图文', { exact: true }).click()
      await frame.getByText('复制选中的图文').waitFor()
      assert.equal(await frame.locator('.tourInput').count(), 0)
      await page.keyboard.press('Control+c')
      await step('paste')
      await page.keyboard.press('Control+v')
      await step('result')
      await frame.getByText('继续练习').click()
      await step('done')
      await page.getByText('完成体验').click()
      assert.equal(fs.readFileSync(marker, 'utf8'), version)
    } else {
      await delay(400)
      assert.equal(await page.locator('iframe').count(), 0)
    }
    await page.keyboard.press('Control+,')
    await page.getByText('重新体验新手引导').click()
    await step('drop')
    await page.getByText('退出引导').click()
    assert.equal(fs.readFileSync(marker, 'utf8'), expected ? version : previous)
    assert.deepEqual(app.errors, [])
    console.log(
      'PASS teaching history from',
      previous,
      expected ? 'only clipboard' : 'announcement only',
      'and replay from drop',
    )
  } finally {
    await app.quit()
  }
}
await check('1.7.18', true)
await check('1.7.19', false)
