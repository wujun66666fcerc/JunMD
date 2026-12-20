import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'markup-'))
const name = path.basename(dir)
const f = path.join(dir, '引用.md')
fs.writeFileSync(path.join(dir, 'demo.png'), new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng())
const src = [
  '# 移动图片',
  '~~~\n- [ ] 只读样例\n~~~',
  '- [ ] 待办',
  '![示例][demo]',
  '第一行\n第二行\n第三行',
  '[demo]: demo.png',
].join('\n\n')
fs.writeFileSync(f, src)
const app = await launch([f], name + '/data')
const { page, delay } = app
const writer = page.locator('.writer')
const enter = async (k) => {
  await page.keyboard.press(k)
  await delay(220)
}
try {
  await page.waitForSelector('.photo')
  assert.equal((await app.rpc('boot')).version, JSON.parse(fs.readFileSync('package.json', 'utf8')).version)
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await page.locator('h1').dblclick()
  await page.locator('.paper input[type=checkbox]').click()
  await delay(180)
  assert.equal(await writer.inputValue(), src.replace('- [ ] 待办', '- [x] 待办'))
  await page.locator('.photo').dragTo(page.locator('.paper p').last(), { targetPosition: { x: 20, y: 34 } })
  await delay(200)
  const rest = src.replace('- [ ] 待办', '- [x] 待办').replace('![示例][demo]\n', '')
  assert.equal(await writer.inputValue(), rest.replace('第二行', '第![示例][demo]二行'))
  await enter('Control+z')
  const rect = await writer.boundingBox()
  await page.locator('.photo').dragTo(writer, { targetPosition: { x: 24, y: 5 } })
  await delay(200)
  assert.equal(await writer.inputValue(), rest.replace('# 移动图片', '# ![示例][demo]移动图片'))
  await enter('Control+z')
  await enter('Control+z')
  assert.equal(await writer.inputValue(), src)
  assert.deepEqual(app.errors, [])
  console.log(
    'PASS',
    process.env.JUNMD_TEST_EXE || 'staging',
    'reference image, code sample, task items, soft line drop and preview-to-source drag',
    rect.width,
  )
} finally {
  await app.quit()
}
