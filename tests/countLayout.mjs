import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'count-layout-'))
const file = path.join(dir, '连续笔记.md')
const bytes = Buffer.from('\ufeff# 计划\r\n\r\n' + '沿河继续行走经过一座石桥然后上山'.repeat(370) + '\r\n')
fs.writeFileSync(file, bytes)
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/work')
page.setDefaultTimeout(6000)
const frames = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frames()
}
const size = async (width, height) => {
  await page.setViewportSize({ width, height })
  await frames()
}
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const collisions = {}
async function check(label) {
  await frames()
  const data = await page.evaluate(() => {
    return [...document.querySelectorAll('.center')].map((center) => {
      const count = center.querySelector('.wordCount').getBoundingClientRect()
      const pane = center.getBoundingClientRect()
      const views = [...center.querySelectorAll('.scroll,.sourceScroll')]
      let hits = 0
      for (const view of views) {
        const bounds = view.getBoundingClientRect()
        const paragraph = view.querySelector('.mirror,.paper p')
        const range = document.createRange()
        range.selectNodeContents(paragraph)
        for (let y = 0; y <= 32; y += 8) {
          view.scrollTop = y
          if (bounds.bottom <= count.top) continue
          if (
            [...range.getClientRects()].some(
              (r) =>
                r.bottom > Math.max(count.top, bounds.top) &&
                r.top < Math.min(bounds.bottom, count.bottom) &&
                r.right > count.left &&
                r.left < count.right,
            )
          )
            hits++
        }
        view.scrollTop = 0
      }
      return {
        hits,
        inside:
          count.bottom <= pane.bottom &&
          count.left >= pane.left &&
          count.right <= pane.right &&
          count.top >= pane.top,
        gap: pane.bottom - count.bottom,
        width: pane.width,
        views: views.length,
      }
    })
  })
  console.log(label, JSON.stringify(data))
  assert(data.every((d) => d.inside && d.gap >= 0 && d.gap < 16 && d.views))
  collisions[label] = data.reduce((s, d) => s + d.hits, 0)
  if (process.argv.includes('--shots')) await shot('count-' + label)
}
try {
  await size(1060, 694)
  await page.waitForSelector('.paper.read p')
  await check('read')
  await key('Control+e')
  await page.waitForSelector('.paper.live')
  await check('live')
  await key('Control+/')
  await page.waitForSelector('.writer')
  await check('source')
  await key('Control+/')
  await page.waitForSelector('.paper.read p')
  await click('设置中心')
  await click('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await key('Control+e')
  await page.waitForSelector('.paper.edit p')
  await check('compare')
  await key('Control+e')
  await page.waitForSelector('.paper.read p')
  await click('左右分栏')
  await size(1260, 790)
  await check('split')
  await click('上下分栏')
  await size(840, 620)
  await check('small')
  await key('F11')
  assert.equal(await page.locator('.wordCount').count(), 0)
  await key('F11')
  assert.equal(await page.locator('.wordCount').count(), 3)
  await size(720, 600)
  await click('左右分栏')
  await click('左右分栏')
  await check('tiny')
  const title = page.locator('.active .paneTitle [aria-label="章节大纲"]')
  await title.click()
  const close = page.locator('.active .outline.transient [aria-label="收起章节大纲"]')
  await close.waitFor()
  const titleRow = page.locator('.active .outline.transient .heading > button:last-child')
  assert(
    await titleRow.evaluate((el) => el.scrollWidth <= el.clientWidth),
    'short heading should be readable in a narrow split',
  )
  const box = await page.locator('.active .outline.transient').boundingBox()
  assert(box.x >= -1 && box.x + box.width <= 721 && box.y + box.height <= 601)
  if (process.argv.includes('--shots')) await shot('count-tiny-outline')
  assert(
    await close.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return (
        box.width >= 20 &&
        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      )
    }),
    'outline close in reach',
  )
  await close.click()
  await close.waitFor({ state: 'hidden' })
  assert(fs.readFileSync(file).equals(bytes))
  assert.deepEqual(errors, [])
  assert(
    Object.values(collisions).every((n) => !n),
    'rightmost text hidden by word count ' + JSON.stringify(collisions),
  )
  console.log('PASS word count, visible text at all scroll phases, full and narrow layouts')
} finally {
  await quit()
}
