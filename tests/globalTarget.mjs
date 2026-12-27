import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'global-target-'))
const file = path.join(dir, '同篇命中.md')
const text =
  '# 一篇长文\r\n\r\n第一项 路线。第二项 路线。第三项 路线。\r\n\r\n' +
  '很长的一段文字，阅读时需要滚动到末尾。'.repeat(660) +
  '结尾 路线 与所选结果对应。'
fs.writeFileSync(file, '\ufeff' + text)
const { page, delay, quit, shot, errors } = await launch([file], path.basename(dir) + '/profile')
const failures = []
const check = (label, ok) => {
  console.log(ok ? 'PASS' : 'FAIL', label)
  if (!ok) failures.push(label)
}
const search = async () => {
  await page.keyboard.press('Control+Shift+f')
  await page.locator('.global input').fill('路线')
  await page.waitForSelector('.results[aria-busy=false]')
  assert.equal(await page.locator('.results button').count(), 4)
}
async function verify(prefix) {
  await page.locator('.global').waitFor({ state: 'hidden' })
  await delay(350)
  const info = await page.evaluate(() => {
    const selection = CSS.highlights.get('find-current')
    if (!selection) return { n: 0 }
    const highlights = Array.from(selection).map((h) => {
      const r = new Range()
      r.setStart(h.startContainer, h.startOffset)
      r.setEnd(h.endContainer, h.endOffset)
      const box = r.getBoundingClientRect()
      return [
        r.toString(),
        h.startContainer.textContent.slice(0, h.startOffset).slice(-4),
        box.top,
        box.bottom,
      ]
    })
    return { n: selection.size, highlights, height: innerHeight }
  })
  console.log('current on screen', info)
  const item = info.highlights?.find((h) => h[1].endsWith(prefix))
  check('one current occurrence ' + prefix, info.n === 1 && item?.[0] === '路线')
  check('current occurrence is visible ' + prefix, item?.[2] > 50 && item?.[3] <= info.height)
  if (process.argv.includes('--shots')) await shot('target-' + prefix.trim())
}
try {
  await page.waitForSelector('.paper.read')
  await search()
  const excerpts = await page
    .locator('.results button>span .match')
    .evaluateAll((items) => items.map((i) => i.previousSibling?.textContent.slice(-4)))
  console.log('preview context', excerpts)
  check('each result highlights its own occurrence', excerpts[1] === '第二项 ' && excerpts[2] === '第三项 ')
  await page.locator('.results button').nth(3).click()
  await verify('结尾 ')
  await search()
  await page.locator('.results button').nth(1).click()
  await verify('第二项 ')
  await page.keyboard.press('Control+f')
  const query = page.locator('.find input').first()
  await query.waitFor()
  check(
    'document find continues at the chosen occurrence',
    (await query.inputValue()) === '路线' &&
      (await page.locator('.find small').first().innerText()) === '2/4',
  )
  await page.keyboard.press('Escape')
  await page.locator('.find').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => !CSS.highlights.has('find-current'))
  await search()
  await page.locator('.results button').first().click()
  await page.waitForFunction(() => CSS.highlights.has('find-current'))
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !CSS.highlights.has('find-current'))
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  const view = page.locator('.pane.active .scroll')
  const other = page.locator('.pane:not(.active) .scroll')
  const y = (el) => el.evaluate((box) => box.scrollTop)
  await view.waitFor()
  await delay(250)
  const previous = await y(other)
  await search()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.locator('.global').waitFor({ state: 'hidden' })
  await delay(300)
  check('only the selected pane jumps', Math.abs((await y(other)) - previous) < 2 && (await y(view)) > 1000)
  await view.evaluate((box) => {
    box.scrollTop = 115
  })
  await delay(180)
  const chosen = await y(view)
  for (let i = 0; i < 2; i++) await page.locator('.pane:not(.active) .paneTitle button').first().click()
  await delay(250)
  console.log('reading position on return', chosen, await y(view))
  check('returning to a pane preserves manual scroll after a result', Math.abs((await y(view)) - chosen) < 2)
  await page.locator('.pane.active .closePane').click()
  await page.waitForSelector('.paneTitle', { state: 'hidden' })
  await page.setViewportSize({ width: 520, height: 360 })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await search()
  const item = page.locator('.results button').last()
  await item.scrollIntoViewIfNeeded()
  const excerpt = await item
    .locator('span .match')
    .last()
    .evaluate((el) => {
      const box = el.closest('button>span').getBoundingClientRect(),
        mark = el.getBoundingClientRect()
      return { visible: mark.right <= box.right && mark.left >= box.left, overflow: mark.right - box.right }
    })
  console.log('narrow excerpt', excerpt)
  check('narrow preview includes selected text', excerpt.visible)
  if (process.argv.includes('--shots')) await shot('global-narrow')
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeff' + text)
} finally {
  await quit()
}
assert.deepEqual(failures, [])
