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
    const line = () => page.locator('.sourceSheet').evaluate((e) => e.style.getPropertyValue('--line-top'))
    const initialLine = mode === 'raw' && (await line())
    const before = await next.boundingBox()
    await page.mouse.move(20, 300)
    await next.hover()
    const help = page.locator('.controlHint:popover-open').filter({ hasText: '下一个' })
    await help.waitFor()
    const tip = await help.boundingBox()
    const panel = await page.locator('.find').boundingBox()
    if (process.argv.includes('--shots')) await shot('find-help-' + mode)
    assert(
      tip.y + tip.height <= panel.y || tip.y >= panel.y + panel.height,
      'keep replacement controls visible',
    )
    const tops = []
    for (let i = 0; i < 3; i++) {
      const pos = await position()
      assert.equal(pos.text, '红梅')
      assert(pos.visible && !pos.covered, mode + ' ' + JSON.stringify(pos))
      if (mode === 'raw') {
        assert.equal(await line(), initialLine, 'search must leave the actual insertion row alone')
        const rows = await page.evaluate(() => {
          const [r] = CSS.highlights.get('source-match')
          const node = r.startContainer.parentElement
          const sibling = node.nextElementSibling || node.previousElementSibling
          return [node, sibling].map((el) => getComputedStyle(el).visibility)
        })
        assert.deepEqual(rows, ['visible', 'hidden'], 'only the matched source block should paint')
      }
      tops.push(pos.top)
      assert.deepEqual(await next.boundingBox(), before, 'keep navigation buttons under the pointer')
      if (process.argv.includes('--shots') && i < 2) await shot('visibility-' + mode + i)
      if (i < 2) await next.click()
    }
    if (mode === 'raw') {
      const regex = page.locator('.find').getByRole('button', { name: '正则表达式' })
      await regex.click()
      await query.fill('初绽。\\n\\n原地')
      await page.locator('.find small').getByText('1/1').waitFor()
      const rows = await page.evaluate(() => {
        const [r] = CSS.highlights.get('source-match')
        const a = r.startContainer.parentElement,
          b = r.endContainer.parentElement
        return [r.toString(), ...[a, b, b.nextElementSibling].map((el) => getComputedStyle(el).visibility)]
      })
      assert.deepEqual(rows, ['初绽。\n\n原地', 'visible', 'visible', 'hidden'])
      if (process.argv.includes('--shots')) await shot('find-across')
      await regex.click()
    }
    await press('Escape')
    await page.locator('.find').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.mirror .searching').count(), 0)
    assert.equal(await page.locator('.scroll').evaluate((el) => el.style.getPropertyValue('--find-gap')), '')
    console.log('PASS visible first and last result, stationary controls and cleanup', mode, tops)
  }
  assert.equal(fs.readFileSync(file, 'utf8'), sample)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
