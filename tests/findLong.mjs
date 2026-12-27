import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'dense-')),
  file = path.join(dir, '长文.md')
const mixed = '季7'.repeat(6000)
const before = '🧑🏽‍🔧' + '前'.repeat(23)
const after = '后'.repeat(17) + '𠮷'
const word = '春'.repeat(59) + '🔭' + '雨'.repeat(44) + 'e\u0301' + '松'.repeat(35)
const text =
  'A'.repeat(48000) + 'b\n\n' + '甲'.repeat(15000) + '\n\n' + mixed + '\n\n' + before + word + after + '\n'
fs.writeFileSync(file, text)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const query = page.locator('.find input').first()
const count = page.locator('.find small')
try {
  await page.waitForSelector('.paper.read')
  await key('Control+f')
  await query.fill(word)
  await count.getByText('1/1').waitFor()
  const around = await page
    .locator('.find output mark')
    .evaluate((el) => [el.previousSibling.textContent, el.textContent, el.nextSibling.textContent])
  assert.deepEqual(around, [before, '春'.repeat(59) + '🔭…e\u0301' + '松'.repeat(35), after])
  if (process.argv.includes('--shots')) await shot('find-compound')
  await query.fill('季7')
  assert.equal(await count.innerText(), '1/6000')
  const dense = await page.evaluate(() => {
    const ranges = [...CSS.highlights.get('find-matches')]
    const r = new Range()
    const [first] = ranges
    r.setStart(first.startContainer, first.startOffset)
    r.setEnd(first.endContainer, first.endOffset)
    return { size: ranges.length, content: r.toString(), split: first.startContainer !== first.endContainer }
  })
  assert.equal(dense.size, 1, 'one background across adjacent text nodes')
  assert(dense.split && dense.content === mixed)
  const start = Date.now()
  await query.fill('a')
  assert.equal(await count.innerText(), '1/48000')
  const spans = await page.evaluate(() =>
    Array.from(CSS.highlights.get('find-matches'), (r) => [r.startOffset, r.endOffset]),
  )
  console.log('Dense find, ms and painted ranges', Date.now() - start, spans.length)
  assert.equal(spans.length, 1, 'adjacent results should share the background highlight')
  assert.deepEqual(spans[0], [0, 48000])
  await key('Shift+Enter')
  assert.equal(await count.innerText(), '48000/48000')
  const range = await page.evaluate(() => {
    const [r] = CSS.highlights.get('find-current')
    return [r.startOffset, r.endOffset]
  })
  assert.deepEqual(range, [47999, 48000])
  await key('Control+h')
  const sub = page.locator('.find input').last()
  await sub.fill('文'.repeat(40001))
  assert(await page.locator('.find').getByRole('button', { name: '全部替换', exact: true }).isDisabled())
  assert(await page.locator('.find').getByRole('button', { name: '替换', exact: true }).isEnabled())
  assert.match(await page.locator('.find [role=status]').innerText(), /范围/)
  await sub.fill('')
  await query.fill('A'.repeat(40000) + 'B')
  assert.equal(await count.innerText(), '1/1')
  const snippet = await page.locator('.find output mark').innerText()
  assert(snippet.length < 150 && snippet.endsWith('b'), 'bound long previews without losing their suffix')
  await key('Control+h')
  await page.locator('.find input').last().fill('替换')
  await page.locator('.find').getByRole('button', { name: '替换', exact: true }).click()
  await key('Escape')
  await key('Control+/')
  const writer = page.locator('.writer')
  assert.equal(await writer.inputValue(), 'A'.repeat(8000) + '替换' + text.slice(48001))
  await key('Control+z')
  assert.equal(await writer.inputValue(), text)
  assert.deepEqual(errors, [])
  console.log('PASS dense navigation, long literal, bounded preview, exact replacement and undo')
} finally {
  await quit()
}
