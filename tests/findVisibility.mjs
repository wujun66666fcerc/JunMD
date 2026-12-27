import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'visible-'))
const file = path.join(dir, '屏幕.md')
const sample =
  '山色渐浓，转过山坳是红梅初绽。\n\n原地等候\n\n' +
  '雨过天晴，远山一片青葱。\n\n'.repeat(35) +
  '~~~js\n' +
  'const x = 50\n'.repeat(70) +
  'const bud = "红梅"\n~~~\n'
fs.writeFileSync(file, sample)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const press = (k) => page.keyboard.press(k)
const query = page.locator('.find input').first()
const next = page.locator('.find').getByRole('button', { name: '下一个', exact: true })
async function position() {
  return page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const panel = document.querySelector('.find').getBoundingClientRect()
    const box = document.querySelector('.scroll').getBoundingClientRect()
    const [at] = CSS.highlights.get('source-match') ?? CSS.highlights.get('find-current') ?? []
    if (!at) return {}
    const range = new Range()
    range.setStart(at.startContainer, at.startOffset)
    range.setEnd(at.endContainer, at.endOffset)
    const rect = range.getClientRects()[0]
    const covered =
      rect.right > panel.left && rect.left < panel.right && rect.top < panel.bottom && rect.bottom > panel.top
    return {
      covered,
      visible: rect.top >= box.top && rect.bottom <= box.bottom,
      text: range.toString(),
      top: rect.top,
    }
  })
}
try {
  await page.waitForSelector('.paper.read')
  await page.setViewportSize({ width: 720, height: 460 })
  for (const mode of ['read', 'raw', 'live']) {
    if (mode === 'raw') await press('Control+/')
    if (mode === 'live') {
      await press('Control+/')
      await press('Control+e')
    }
    await page.waitForSelector(mode === 'raw' ? '.writer' : '.paper.' + mode)
    await press('Control+h')
    await query.fill('红梅')
    await page
      .locator('.find small')
      .getByText(/^[12]\/2$/)
      .waitFor()
    const before = await next.boundingBox()
    const tops = []
    for (let i = 0; i < 3; i++) {
      const pos = await position()
      assert.equal(pos.text, '红梅')
      assert(pos.visible && !pos.covered, mode + ' ' + JSON.stringify(pos))
      tops.push(pos.top)
      assert.deepEqual(await next.boundingBox(), before, 'keep navigation buttons under the pointer')
      if (process.argv.includes('--shots') && i < 2) await shot('visibility-' + mode + i)
      if (i < 2) await next.click()
    }
    await press('Escape')
    await page.locator('.find').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.scroll').evaluate((el) => el.style.getPropertyValue('--find-gap')), '')
    console.log('PASS visible first and last result, stationary controls and cleanup', mode, tops)
  }
  assert.equal(fs.readFileSync(file, 'utf8'), sample)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
