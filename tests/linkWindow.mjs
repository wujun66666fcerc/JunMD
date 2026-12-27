import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-window-'))
const file = path.join(dir, '摘录.md')
const source = [
  '开头一行',
  '## 1 号',
  '## 2 号',
  ...Array.from({ length: 1180 }, (_, i) => '## 章节 ' + (i + 1)),
].join('\n\n')
fs.writeFileSync(file, source)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/work')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const key = async (name) => {
  await page.keyboard.press(name)
  await frame()
}
const read = () =>
  page.locator('.linkResults').evaluate((el) => {
    const sel = el.querySelector('[aria-selected=true]')
    const dialog = el.closest('dialog')
    const { top, bottom } = dialog.getBoundingClientRect()
    const input = dialog.querySelector('input')
    const r = sel?.getBoundingClientRect()
    const v = el.getBoundingClientRect()
    const range = input.getBoundingClientRect()
    return {
      selected: sel?.getAttribute('aria-posinset'),
      active: document.activeElement === input,
      visible: !!r && r.top >= Math.max(top, v.top) - 1 && r.bottom <= Math.min(v.bottom, bottom) + 1,
      search: range.top >= top && range.bottom <= bottom,
      overflow: [dialog.scrollHeight - dialog.clientHeight, dialog.scrollWidth - dialog.clientWidth],
      rows: el.querySelectorAll('button').length,
    }
  })
try {
  page.setDefaultTimeout(6000)
  await page.waitForSelector('.paper h2')
  await key('Control+e')
  await key('Control+Home')
  await key('Control+k')
  const input = page.locator('dialog input')
  await input.waitFor()
  await input.fill('章节 2')
  await input.evaluate((el) => {
    for (const key of ['ArrowDown', 'PageDown', 'Enter'])
      for (const isComposing of [true, false])
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            isComposing,
            keyCode: isComposing ? 13 : 229,
          }),
        )
  })
  await frame()
  assert.equal((await read()).selected, '1')
  await input.fill('找不到这个条目')
  await key('Enter')
  assert.equal(await input.getAttribute('aria-activedescendant'), null)
  assert.equal(await page.getByRole('status').filter({ hasText: '未找到' }).count(), 1)
  await input.fill('')
  const issues = []
  for (const [width, height] of [
    [980, 650],
    [710, 468],
    [540, 360],
    [420, 302],
  ]) {
    await page.setViewportSize({ width, height })
    await key('Home')
    await key('End')
    const end = await read()
    console.log('last option', width, height, JSON.stringify(end))
    if (process.argv.includes('--shots') && width <= 540) await shot('link-end-' + width)
    if (
      !end.visible ||
      !end.search ||
      !end.active ||
      end.selected !== '1182' ||
      end.overflow.some((v) => v > 1)
    )
      issues.push(width)
  }
  await page.setViewportSize({ width: 920, height: 660 })
  await key('Home')
  const audit = await page.locator('.linkResults').evaluate(async (el) => {
    let holes = 0,
      hidden = 0,
      maxRows = 0
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const positions = []
    const step = el.scrollHeight / Number(el.querySelector('[role=option]').getAttribute('aria-setsize'))
    await frame()
    for (let i = 0; i < 36; i++) {
      el.scrollTop = ((el.scrollHeight - el.clientHeight) * ((i * 17) % 37)) / 36
      await frame()
      const v = el.getBoundingClientRect()
      const expected = Math.floor((el.scrollTop + el.clientHeight / 2) / step) + 1
      const y = v.top + (expected - 0.5) * step - el.scrollTop
      const row = document.elementFromPoint(v.left + 62, y)?.closest('[role=option]')
      if (!row || Number(row.getAttribute('aria-posinset')) !== expected) holes++
      const b = el.querySelector('[aria-selected=true]')?.getBoundingClientRect()
      if (!b || b.top < v.top - 1 || b.bottom > v.bottom + 1) hidden++
      maxRows = Math.max(maxRows, el.querySelectorAll('button').length)
      positions.push(el.scrollTop)
    }
    return { holes, hidden, maxRows, positions: new Set(positions).size }
  })
  console.log('scroll', audit)
  await key('Escape')
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
  assert.equal(audit.holes, 0)
  assert.equal(audit.hidden, 0)
  assert(audit.maxRows <= 36 && audit.positions === 36)
} finally {
  await quit()
}
