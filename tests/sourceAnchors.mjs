import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'anchors-')),
  file = path.join(dir, '定位.md')
const source = [
  '# 前言\n# 前言',
  Array.from({ length: 48 }, (_, i) => '$$\\frac{x_' + i + '}{z}$$').join('\n\n'),
  '# 阅读定位',
  ...Array.from({ length: 100 }, (_, i) => '正文' + i),
  '# 尾章',
  '~~~js\n' + 'let a=0;\n'.repeat(80) + '~~~',
  '[网址](https://example.org/needle)',
  'needle',
]
  .join('\n\n')
  .replace('\n', '\r\n')
fs.writeFileSync(file, source)
const { page, quit, delay, errors, shot } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const heading = page.locator('.paper.read h1').filter({ hasText: '阅读定位' })
try {
  await page.setViewportSize({ width: 1240, height: 720 })
  await heading.evaluate((el) => el.scrollIntoView())
  await delay(350)
  const y = (await heading.boundingBox()).y
  await key('Control+/')
  const writer = page.locator('.writer')
  await writer.waitFor()
  await delay(400)
  await key('Control+/')
  await heading.waitFor()
  await delay(400)
  const after = (await heading.boundingBox()).y
  console.log('Mode switch position', y, after)
  await key('Control+h')
  await page.locator('.find input').first().fill('needle')
  await delay(300)
  const snippet = await page.locator('.find output').allTextContents()
  console.log('Source match', snippet)
  await shot('anchors-find')
  await key('Enter')
  await delay(250)
  const second = await page.evaluate(() => {
    const [at] = CSS.highlights.get('find-current') ?? []
    return at?.startContainer.textContent.slice(at.startOffset, at.endOffset)
  })
  await key('Shift+Enter')
  await page.locator('.find input').last().fill('changed')
  await page.locator('.find').getByRole('button', { name: '替换', exact: true }).click()
  await key('Escape')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), source.replace('needle', 'changed'))
  await key('Control+z')
  await key('Control+/')
  await writer.waitFor()
  await key('Control+Home')
  await key('Enter')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), '\r\n' + source)
  await key('Control+z')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  // Identical text does not imply identical on-disk separators.
  await writer.evaluate((el) => el.setSelectionRange(0, '# 前言\n'.length))
  await key('Delete')
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), source.slice('# 前言\r\n'.length))
  assert.ok(Math.abs(y - after) < 5)
  assert.ok(snippet[0]?.includes('org/needle'))
  assert.equal(second, 'needle')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
