import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'motion-'))
const file = path.join(dir, '湖边的四季与一座小城的步行记录.md')
fs.writeFileSync(file, '# 走过四季\n\n' + '## 章节\n\n沿着湖岸走。\n\n先做好准备，再出发。\n\n'.repeat(600))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const panes = page.locator('.pane'),
  first = panes.first(),
  tab = first.locator('.paneTab')
const more = first.locator('[aria-label="分区菜单"]')
const click = (name) => page.locator('.top [aria-label="' + name + '"]').click()
const menu = page.locator('.menu')
const settled = async () => {
  await page.waitForSelector('[data-settling]', { state: 'detached' })
  assert.equal(await page.locator('[data-exchange],[data-lifted],.movingPane,.tabPreview,.menu').count(), 0)
}
try {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1440, height: 810 })
  await page.waitForSelector('.paper.read')
  await click('上下分栏')
  await tab.click()
  await click('左右分栏')
  await tab.click()
  assert.equal(await menu.count(), 0)
  await tab.click({ button: 'right' })
  assert.equal(await menu.count(), 0)
  await more.click()
  await menu.waitFor()
  await more.click()
  assert.equal(await menu.count(), 0)
  await more.focus()
  await page.keyboard.press('Enter')
  await menu.waitFor()
  await page.keyboard.press('Escape')
  assert(await more.evaluate((el) => document.activeElement === el))
  await more.click()
  const other = panes.last().locator('.paneTab')
  await other.click()
  assert.equal(await menu.count(), 0)
  assert.equal(await other.getAttribute('aria-pressed'), 'true')
  await tab.focus()
  await page.keyboard.press('Space')
  assert.equal(await tab.getAttribute('aria-pressed'), 'true')
  assert.equal(await menu.count(), 0)
  console.log('PASS click and keyboard select only, ellipsis toggles and dismisses, focus restored')

  const timing = await page.evaluate(async () => {
    const tabs = [...document.querySelectorAll('.paneTab')]
    const samples = []
    for (let i = 0; i < 18; i++) {
      const start = performance.now()
      tabs[i % 3].click()
      await Promise.resolve()
      const node = document.querySelector('.active .paneTab')
      node.getBoundingClientRect()
      samples.push(Math.round(performance.now() - start))
      if (node !== tabs[i % 3]) throw Error('wrong pane')
    }
    return samples
  })
  assert.equal(await page.locator('.paper section').count(), 5403)
  console.log('PASS 3 panes, 1801 blocks per pane, click to layout (ms)', timing.join(','))
  const sc = first.locator('.scroll')
  await sc.evaluate((el) => (el.scrollTop = 1540))
  const start = await tab.boundingBox(),
    x = start.x + 55,
    y = start.y + 13
  const initial = await first.boundingBox()
  await first.evaluate((el) => {
    window.dragSections = el.querySelectorAll('section')
    window.dragChanges = 0
    window.watchDrag = new MutationObserver((list) => (window.dragChanges += list.length))
    window.watchDrag.observe(el.querySelector('.paper'), { childList: true, subtree: true })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 2, y + 2)
  assert.equal(await page.locator('[data-lifted]').count(), 0)
  const across = Math.round(initial.width)
  const down = Math.round(initial.height)
  for (const [dx, dy, over] of [
    [across, 20, true],
    [200, 145, false],
    [32, down, true],
    [across + 40, 50, true],
  ]) {
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
    await page.waitForFunction(
      ([dx, dy]) => {
        const title = document.querySelector('.paneDragTitle')
        const rect = title?.getBoundingClientRect()
        return rect && Math.abs(rect.x - dx - 12) < 1 && Math.abs(rect.y - dy - 14) < 1
      },
      [x + dx, y + dy],
    )
    const rects = await first.evaluate((el) => {
      const box = (n) => n.getBoundingClientRect().toJSON()
      return [
        box(el),
        box(el.querySelector('.scroll')),
        box(el.querySelector('.outline')),
        box(el.querySelector('.paneTab')),
      ]
    })
    const [pane, body, outline, title] = rects
    assert.equal(pane.x, initial.x)
    assert.equal(pane.y, initial.y)
    assert.equal(pane.width, initial.width)
    assert.equal(pane.height, initial.height)
    assert.equal(await page.locator('[data-exchange]').count(), Number(over))
    for (const box of [body, outline, title]) {
      assert(
        box.x >= pane.x - 1 &&
          box.right <= pane.right + 1 &&
          box.y >= pane.y - 1 &&
          box.bottom <= pane.bottom + 1,
      )
    }
  }
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await settled()
  assert.deepEqual(await first.boundingBox(), initial)
  assert.equal(await sc.evaluate((el) => el.scrollTop), 1540)
  assert(
    await first.evaluate((el) => {
      window.watchDrag.disconnect()
      return (
        window.dragChanges === 0 &&
        [...el.querySelectorAll('section')].every((n, i) => n === window.dragSections[i])
      )
    }),
  )
  console.log(
    'PASS only title follows pointer within 1px, pane stays still, reversed direction, no body rebuild, Escape',
  )

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + across, y + 24, { steps: 3 })
  await page.waitForSelector('[data-lifted]')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  await settled()
  assert.deepEqual(await first.boundingBox(), initial)
  await tab.evaluate((el) =>
    el.addEventListener(
      'gotpointercapture',
      (e) => {
        window.capturedId = e.pointerId
      },
      { once: true },
    ),
  )
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + across, y + 24, { steps: 3 })
  await page.waitForSelector('[data-exchange]')
  assert(
    await tab.evaluate((el) => {
      if (!el.hasPointerCapture(window.capturedId)) return false
      el.releasePointerCapture(window.capturedId)
      return true
    }),
  )
  await page.mouse.move(x + across + 3, y + 24)
  await page.waitForSelector('[data-lifted]', { state: 'detached' })
  await page.mouse.up()
  await settled()
  assert.deepEqual(await first.boundingBox(), initial)
  assert.equal(await page.locator('[data-exchange]').count(), 0)
  console.log('PASS lost pointer capture cancels an active exchange before release')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + across, y + 24)
  await page.mouse.up()
  assert.equal(await page.locator('[data-settling]').count(), 0)
  assert((await first.boundingBox()).x > initial.x + 400)
  await settled()
  console.log('PASS focus loss cancels, one-move flick exchanges, reduced motion skips settling')
  const active = await page.locator('.pane.active').getAttribute('data-pane')
  await page.locator('.pane:not(.active) .closePane').first().click()
  assert.equal(await page.locator('.pane.active').getAttribute('data-pane'), active)
  await page.setViewportSize({ width: 720, height: 460 })
  await click('左右分栏')
  await click('左右分栏')
  await click('左右分栏')
  const tiny = page.locator('.active .paneTitle [aria-label="分区菜单"]')
  assert((await tiny.boundingBox()).width >= 20)
  await tiny.click()
  await menu.waitFor()
  assert.equal(await menu.getByText('关闭此分区').count(), 1)
  assert.deepEqual(errors, [])
  console.log('PASS close inactive pane without losing selection, ellipsis works at 68px')
} catch (e) {
  await shot('motion-error')
  throw e
} finally {
  await quit()
}
