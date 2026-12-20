import { launch, root, traceGrip } from './driver.mjs'
import { Resvg } from '@resvg/resvg-js'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'resize-'))
const file = path.join(dir, '图和代码.md')
const source = '# 对照\n\n问题一\n\n![图片](<A.png>)\n\n![图片](<B.png>)\n\n~~~js\nlet v=0\n~~~'
for (const label of ['A', 'B']) {
  const img = new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="450" height="125"><rect width="450" height="125" fill="' +
      (label === 'A' ? '#1a615b' : '#456591') +
      '"/></svg>',
  )
  fs.writeFileSync(path.join(dir, label + '.png'), img.render().asPng())
}
fs.writeFileSync(file, source)
const { page, quit, delay, errors } = await launch([file], path.basename(dir) + '/data')
try {
  await page.waitForSelector('.photo img')
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.paper.live')
  await traceGrip(page)
  const cdp = await page.context().newCDPSession(page)
  await page.evaluate(() => {
    window.resizeTrace = []
    for (const t of [
      'pointerdown',
      'gotpointercapture',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
      'blur',
    ]) {
      window.addEventListener(
        t,
        (e) => {
          if (t === 'blur' && e.target !== window) return
          window.resizeTrace.push([
            t,
            document.hasFocus(),
            e.target.dataset?.corner ?? e.target.className,
            document.querySelector('.photo')?.style.width,
          ])
        },
        true,
      )
    }
  })
  const photo = page.locator('.photo').first()
  const resize = async (i, reason) => {
    await photo.locator('img').click()
    const grip = photo.locator('[data-corner=se]')
    const { x, y } = await grip.boundingBox()
    await page.mouse.move(x + 6, y + 6)
    await page.mouse.down()
    if (reason === 'released') {
      await page.mouse.move(x - 6, y + 3)
      await page.waitForFunction(() => document.querySelector('.photo').style.width !== 'fit-content')
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 0, x: x - 6, y: y + 3 })
      await page.waitForFunction(() => !document.querySelector('.heldGrip'))
      console.log('Interrupted resize', JSON.stringify(await page.evaluate(() => window.gripTrace.slice(-4))))
    }
    await page.mouse.move(x - 110, y - 20, { steps: i % 2 ? 1 : 10 })
    if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    if (reason === 'escape') await page.keyboard.press('Escape')
    await page.mouse.up()
    if (reason) {
      assert.equal(await photo.evaluate((el) => el.style.width), 'fit-content')
      await page.keyboard.press('Escape')
      return
    }
    await page.waitForFunction(() => document.querySelector('.photo').style.width === '336px')
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    assert.equal(
      fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
      source.replace('![图片]', '![图片|336]'),
    )
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => document.querySelector('.photo').style.width === 'fit-content')
  }
  await resize(0, 'released')
  for (let i = 0; i < 24; i++) await resize(i)
  console.log(
    'PASS 24 image resize and save cycles, alternating fast and slow drag, exact disk text and undo',
  )
  await resize(0, 'blur')
  await resize(1, 'escape')
  await page.keyboard.press('Control+s')
  await delay(200)
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), source)
  assert.deepEqual(errors, [])
  console.log('PASS blur and Escape each discard only the uncommitted resize')
} catch (e) {
  console.error(await page.evaluate(() => window.gripTrace))
  console.error(await page.evaluate(() => window.resizeTrace?.slice(-16)))
  throw e
} finally {
  await quit()
}
