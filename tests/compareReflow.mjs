import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'reflow-'))
const file = path.join(dir, '对照.md')
const { promise: ready, resolve: release } = Promise.withResolvers()
const { promise: second, resolve: releaseSecond } = Promise.withResolvers()
const server = http.createServer(async (req, res) => {
  await (req.url.startsWith('/next') ? second : ready)
  res.setHeader('Content-Type', 'image/svg+xml')
  res.end(fs.readFileSync('tests/sample.svg'))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
server.unref()
const text = [
  '# 开头',
  ...Array.from(
    { length: 4 },
    (_, i) => '![图](http://127.0.0.1:' + server.address().port + '/' + i + '.svg)',
  ),
  '![图](http://127.0.0.1:' + server.address().port + '/next.svg)',
  '$$\\frac{x}{y}$$',
  '~~~js\n' + 'let a=1\n'.repeat(48) + '~~~',
  '~~~mermaid\ngraph LR\n A --> B\n~~~',
  '| 列甲 | 列乙 |\n|---|---|\n|' + '列'.repeat(160) + '|1|',
  'https://example.org/' + 'a'.repeat(350),
  '# 定位',
  ...Array.from({ length: 18 }, (_, i) => '第一段' + i),
  '# 次节',
  ...Array.from({ length: 70 }, (_, i) => '内容' + i),
].join('\n\n')
fs.writeFileSync(file, text)
const { page, delay, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
try {
  await page.waitForSelector('.paper.read')
  const button = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await button('设置中心')
  await button('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.writer')
  await page.locator('.paper .diagram svg').first().waitFor({ state: 'attached', timeout: 5000 })
  const section = (source, label) =>
    page.locator((source ? '.mirror' : '.paper') + ' > [data-from="' + text.indexOf('# ' + label) + '"]')
  const position = (source, label, scroll = false) =>
    section(source, label).evaluate((el, scroll) => {
      const view = el.closest('.scroller')
      const y = () => el.getBoundingClientRect().top - view.getBoundingClientRect().top
      if (scroll) view.scrollTop += y()
      return y()
    }, scroll)
  const measure = async (label) => [
    await position(true, label),
    await position(false, label),
    (await page.locator('.heading.current').innerText()).trim(),
  ]
  await page.locator('.writer').focus()
  await position(true, '定位', true)
  await delay(300)
  const before = await measure('定位')
  release()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.paper img')].filter((img) => img.naturalWidth > 0).length === 4,
    null,
    { timeout: 5000 },
  )
  await delay(350)
  const after = await measure('定位')
  await shot('compare-reflow')
  await position(false, '次节', true)
  await delay(250)
  const reverse = await measure('次节')
  releaseSecond()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.paper img')].filter((img) => img.naturalWidth > 0).length === 5,
    null,
    { timeout: 5000 },
  )
  await delay(350)
  const reverseAfter = await measure('次节')
  console.log('source before/after', before, after, 'preview before/after', reverse, reverseAfter)
  for (const [src, preview] of [before, after, reverse, reverseAfter]) {
    assert.ok(Math.abs(src - preview) < 4)
    assert.ok(Math.abs(src) < 4)
  }
  assert.deepEqual([before[2], after[2], reverse[2], reverseAfter[2]], ['定位', '定位', '次节', '次节'])
  const bounds = await page.locator('.preview .scroll').evaluate((el) => [el.clientWidth, el.scrollWidth])
  assert.equal(bounds[0], bounds[1])
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), text)
} finally {
  release()
  releaseSecond()
  server.close()
  await quit()
}
