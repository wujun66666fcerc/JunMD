import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { categories, releases, releaseDelta } from '../src/releases.ts'

const dir = fs.mkdtempSync(path.join(root, 'whats-new-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '周末的阅读清单.md')
const data = path.join(dir, 'data')
const record = path.join(data, 'used-versions')
const state = path.join(data, 'workspace.json')
const source = '# 周末的阅读清单\r\n\r\n先挑一本想读的书。\r\n'
const [current] = releases[0]
const [previous] = releases[1]
fs.writeFileSync(file, source)
const seen = () => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').trim().split(/\r?\n/) : [])
const notice = (page) => page.getByRole('dialog', { name: 'JunMD 已更新' })
async function run(history, check) {
  if (history) fs.writeFileSync(record, history.join('\n'))
  const app = await launch([file], profile)
  try {
    const { page, delay } = app
    await page.locator('.paper.read').waitFor()
    for (let i = 0; i < 80 && seen()[0] !== current; i++) await delay(40)
    assert.equal(seen()[0], current)
    await check(app, notice(page))
    assert.equal(fs.readFileSync(file, 'utf8'), source)
    assert.deepEqual(app.errors, [])
  } finally {
    await app.quit()
  }
}
const silent = async ({ delay }, dialog) => {
  await delay(200)
  assert.equal(await dialog.count(), 0)
}
const fits = async (dialog) => {
  const box = await dialog.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return [
      Math.abs(r.left + r.right - innerWidth) < 2,
      Math.abs(r.top + r.bottom - innerHeight) < 2,
      r.left >= 0 &&
        r.top >= 0 &&
        el.scrollWidth === el.clientWidth &&
        el.scrollHeight <= el.clientHeight + 1,
      [...el.querySelectorAll('button')].every((button) => {
        const b = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
      }),
    ]
  })
  assert.deepEqual(box, [true, true, true, true])
}
await run(null, silent)
await run(null, silent)
await run(['9.9.9'], silent)
await run([previous, current], silent)
assert.deepEqual(seen(), [current, previous])
console.log('PASS no announcement for fresh install, same version, downgrade, return to seen version')
await run([previous], async ({ page, shot }, dialog) => {
  await dialog.waitFor()
  assert.equal(await dialog.locator('summary').count(), 0)
  assert.equal(await dialog.locator('.releaseRow').count(), 1)
  assert.deepEqual(
    await dialog.locator('li').allTextContents(),
    categories.flatMap((name) => releases[0][1][name] ?? []),
  )
  assert.equal(await dialog.locator('.releaseVersions b').innerText(), current)
  await fits(dialog)
  await shot('release-single')
  await page.keyboard.press('Tab')
  assert(
    await dialog
      .getByRole('button', { name: '关闭' })
      .evaluate((el) => document.hasFocus() && document.activeElement === el),
  )
  await page.keyboard.press('Shift+Tab')
  assert(
    await dialog.getByText('知道了').evaluate((el) => document.hasFocus() && document.activeElement === el),
  )
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+/')
  await page.locator('.writer').waitFor()
})
await run(null, silent)
const start = '1.5.33'
await run([start], async ({ page, shot }, dialog) => {
  await dialog.waitFor()
  const history = releaseDelta(start, current)
  assert.equal(await dialog.locator('details,summary').count(), 0)
  assert.equal(await dialog.locator('.releaseTitle img').evaluate((img) => img.naturalWidth > 0), true)
  assert.deepEqual(
    await dialog.locator('.releaseRow h2').allTextContents(),
    history.map(([v]) => v),
  )
  const groups = await dialog
    .locator('.releaseRow')
    .evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('h3')].map((h) => h.textContent)))
  assert.deepEqual(
    groups,
    history.map(([, items]) => categories.filter((c) => items[c]?.length)),
  )
  const contrast = await page.evaluate(() => {
    const root = document.documentElement
    const theme = root.dataset.theme
    const ctx = document.createElement('canvas').getContext('2d')
    const luminance = (color) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((value) => {
        const c = value / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return r * 0.2126 + g * 0.7152 + b * 0.0722
    }
    const ratios = []
    for (const t of ['light', 'dark', 'mint', 'warm', 'paper']) {
      root.dataset.theme = t
      const labels = document.querySelectorAll('.releaseRow h3')
      const colors = new Set()
      for (const label of labels) {
        const style = getComputedStyle(label)
        colors.add(style.color)
        const a = luminance(style.color),
          b = luminance(style.backgroundColor)
        ratios.push((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05))
      }
      if (colors.size !== 4) throw Error('Expected four distinct category colours in ' + t)
    }
    root.dataset.theme = theme
    return Math.min(...ratios)
  })
  console.log('Category contrast minimum across five themes', contrast.toFixed(2))
  assert(contrast >= 4.5)
  await fits(dialog)
  await shot('release-multi')
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await shot('release-multi-dark')
  await page.setViewportSize({ width: 375, height: 320 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await fits(dialog)
  const list = dialog.locator('.releaseBody')
  await list.evaluate((el) => {
    el.scrollTop = 0
  })
  assert(await list.evaluate((el) => el.clientWidth === el.scrollWidth && el.scrollHeight > el.clientHeight))
  await shot('release-small-dark')
  await list.press('End')
  await page.waitForFunction(() => {
    const el = document.querySelector('.releaseBody')
    return el.scrollTop + el.clientHeight >= el.scrollHeight - 1
  })
  await fits(dialog)
  await shot('release-end-dark')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await dialog.waitFor({ state: 'detached' })
})
await run([previous], async ({ page }, dialog) => {
  await dialog.waitFor()
  await page.reload()
  await page.locator('.paper.read').waitFor()
  assert.equal(await dialog.count(), 0)
})
await run(null, silent)
console.log(
  'PASS release delta, centering, long history, keyboard, short dark window and reload without dismissal',
)
const session = JSON.parse(fs.readFileSync(state))
const id = session.layout.pane.doc
session.unsaved = { [id]: { text: '未保存的文字', clean: source, encoding: 'utf8', eol: '\r\n' } }
fs.writeFileSync(state, JSON.stringify(session))
fs.writeFileSync(record, previous)
const app = await launch([], profile)
try {
  const { page } = app
  const recovery = page.getByRole('dialog', { name: '发现未保存的草稿' })
  await recovery.waitFor()
  assert.equal(await notice(page).count(), 0)
  assert.deepEqual(seen(), [previous])
  await recovery.getByText('恢复编辑').click()
  await notice(page).waitFor()
  await notice(page).getByText('知道了').click()
  await page.locator('.paper p').filter({ hasText: '未保存的文字' }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  assert.equal(seen()[0], current)
  console.log('PASS recovery takes priority, then announcement; original untouched')
} finally {
  await app.quit()
}
