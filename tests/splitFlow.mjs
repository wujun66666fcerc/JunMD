import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'split-flow-'))
const profile = path.join(path.basename(dir), 'profile')
const file = path.join(dir, '阅读.md')
const requests = []
const server = http.createServer((req, res) => {
  requests.push(req.url)
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end('<title>参考页' + req.url + '</title><h1>分栏阅读</h1>')
})
await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
const url = 'http://127.0.0.1:' + server.address().port
const heavy = process.argv.includes('--long')
const text = Array.from(
  { length: heavy ? 3000 : 900 },
  (_, i) =>
    (i % 30 ? '' : '## 山谷 ' + i + '\n\n') +
    '沿河散步，记录水位变化和岸边的植物。'.repeat(6) +
    i +
    (i % 5 ? '' : '\n\n~~~js\nconst height = ' + i + '\n~~~'),
).join('\n\n')
const other = path.join(dir, '对照.md')
if (heavy) fs.writeFileSync(other, '# 对照\n\n' + text)
fs.writeFileSync(file, '# 记录\n\n[参照](' + url + '/1) [下一页](' + url + '/2) [本节](#记录)\n\n' + text)
let app
try {
  app = await launch(heavy ? [other, file] : [file], profile)
  const { page, delay, errors, shot } = app
  await page.setViewportSize({ width: 1730, height: 875 })
  await page.waitForSelector('.read a')
  await page.evaluate(() => {
    window.calls = []
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (data) => {
      if (data.op.startsWith('browser') || data.op === 'launch') calls.push(data)
      if (data.op === 'launch') return
      post(data)
    }
  })
  const link = page.locator('.read a').first()
  const browser = page.locator('.pane:has(.browserRoot)')
  const doc = page.locator('.pane:has(.paper)')
  const drag = async (source, dest, x, y, cancel = false) => {
    const start = await source.boundingBox()
    const end = await dest.boundingBox()
    await page.mouse.move(start.x + 8, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x + x * end.width, end.y + y * end.height, { steps: 7 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(230)
  }
  if (process.argv.includes('--immediate')) {
    // Keep a second long reader mounted throughout. Start wheel input with the
    // actual navigation, before waiting for the new page or its first frame.
    await page.getByRole('button', { name: '上下分栏', exact: true }).first().click()
    const reader = doc.first()
    await reader.locator('.paneTab').click()
    await doc.nth(1).locator('.paper').waitFor()
    const id = await reader.getAttribute('data-pane')
    const cdp = await app.ctx.newCDPSession(page)
    await cdp.send('Performance.enable')
    const metrics = async () =>
      Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const previous = new Map()
    let current = '阅读'
    for (const name of ['浏览器', '对照', '阅读', '对照', '阅读']) {
      await reader.locator('.paneTab').click()
      const box = await reader.locator('.scroll').boundingBox()
      await page.mouse.move(box.x + 130, box.y + 148)
      const before = await metrics()
      const start = previous.get(name) || 0
      await page.evaluate(
        ({ id, name, start }) => {
          const pane = document.querySelector('[data-pane="' + id + '"]')
          const original = pane.querySelector('.paper')
          const trigger =
            name === '浏览器'
              ? document.querySelector('.top [aria-label="内置浏览器"]')
              : [...document.querySelectorAll('.treeRow')].find((el) => el.innerText.includes(name))
          const frames = []
          const t = performance.now()
          let last = t
          window.sample = { frames }
          const tick = () => {
            const now = performance.now()
            frames.push(Math.round(now - last))
            last = now
            if (name === '浏览器' ? document.querySelector('.browserRoot') : !original.isConnected) {
              const y = pane.querySelector('.scroll').scrollTop
              sample.ready ??= Math.round(now - t)
              if (y > start + 1) sample.moved ??= Math.round(now - t)
            }
            if (!sample.done) requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
          setTimeout(() => trigger.click(), 0)
        },
        { id, name, start },
      )
      for (let i = 0; i < 24; i++) await page.mouse.wheel(0, 127)
      await delay(100)
      const report = await reader.evaluate((el) => {
        sample.done = true
        const { ready, moved, frames } = sample
        return {
          ready,
          moved,
          max: Math.max(...frames),
          slow: frames.filter((f) => f > 33).length,
          top: el.querySelector('.scroll').scrollTop,
          heading: el.querySelector('h1').innerText,
        }
      })
      const after = await metrics()
      const times = ['LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration'].map((k) =>
        Math.round(1000 * (after[k] - before[k])),
      )
      console.log(name, JSON.stringify(report), 'layout/style/script/task ms', times.join('/'))
      assert(report.ready && report.moved && report.top > start)
      if (name !== '浏览器') current = name
      assert.equal(report.heading, current === '阅读' ? '记录' : '对照')
      previous.set(current, report.top)
      assert.equal(
        await doc
          .nth(1)
          .locator('.scroll')
          .evaluate((el) => el.scrollTop),
        0,
      )
      assert.equal(await browser.count(), 1)
      if (name === '浏览器') {
        await page.getByLabel('输入网址').fill(url + '/1')
        await page.getByRole('button', { name: '访问', exact: true }).click()
      }
    }
    await browser.locator('.paneTab').filter({ hasText: '参考页/1' }).waitFor()
    assert.equal(fs.readFileSync(other, 'utf8'), '# 对照\n\n' + text)
  } else if (process.argv.includes('--measure')) {
    await page.getByRole('button', { name: '内置浏览器' }).click()
    await page.getByLabel('输入网址').fill(url + '/1')
    await page.getByRole('button', { name: '访问', exact: true }).click()
    const stats = async (dragging) =>
      page.evaluate(async (dragging) => {
        const view = document.querySelector('.scroll')
        const bar = document.querySelector('.split > i.row')
        const x = bar.getBoundingClientRect().left
        const send = (type, i) =>
          bar.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              buttons: type === 'pointerup' ? 0 : 1,
              clientX: x + i * 4,
              clientY: 400,
              isPrimary: true,
              pointerId: 1,
            }),
          )
        const frames = []
        const before = calls.length
        if (dragging) send('pointerdown', 0)
        let last = performance.now()
        let min = x
        for (let i = 1; i <= 48; i++) {
          if (dragging) send('pointermove', i <= 24 ? -i : i - 48)
          else view.scrollTop += 96
          await new Promise(requestAnimationFrame)
          const now = performance.now()
          frames.push(Math.round(now - last))
          last = now
          if (dragging) min = Math.min(min, bar.getBoundingClientRect().left)
        }
        if (dragging) send('pointerup', 0)
        frames.sort((a, b) => a - b)
        return {
          p50: frames[24],
          p95: frames[45],
          max: frames[47],
          slow: frames.filter((f) => f > 33).length,
          messages: calls.length - before,
          top: view.scrollTop,
          moved: x - min,
        }
      }, dragging)
    const startup = await stats(false),
      warm = await stats(false),
      resize = await stats(true)
    console.log('startup scroll', startup, 'warm scroll', warm, 'resize', resize)
    assert(warm.top > startup.top && resize.moved >= 88)
    assert(resize.messages < 10, 'browser layout must stay quiet during drag')
    if (heavy) {
      await doc.locator('h1').evaluate((el) => el.closest('.pane').querySelector('.paneTab').click())
      const wheel = async () => {
        const rect = await doc.locator('.scroll').boundingBox()
        await page.mouse.move(rect.x + 132, rect.y + 200)
        const before = await doc.locator('.scroll').evaluate((el) => el.scrollTop)
        const t = performance.now()
        for (let i = 0; i < 24; i++) await page.mouse.wheel(0, 127)
        await delay(100)
        const after = await doc.locator('.scroll').evaluate((el) => el.scrollTop)
        console.log('wheel ms', Math.round(performance.now() - t), after)
        assert(after > before)
      }
      await wheel()
      const positions = new Map()
      for (const name of ['对照', '阅读', '对照', '阅读', '对照', '阅读']) {
        const prior = await doc.locator('.scroll').evaluate((el) => el.scrollTop)
        positions.set(name === '对照' ? '阅读' : '对照', prior)
        await delay(250)
        const switched = await page.evaluate(async (name) => {
          const item = [...document.querySelectorAll('.treeRow')].find((el) => el.innerText.includes(name))
          const old = document.querySelector('.paper')
          const t = performance.now()
          item.click()
          while (old.isConnected && performance.now() - t < 3000) await new Promise(requestAnimationFrame)
          await new Promise(requestAnimationFrame)
          return [
            Math.round(performance.now() - t),
            document.querySelector('.scroll').scrollTop,
            document.querySelectorAll('.paperGroup[style]').length,
          ]
        }, name)
        assert(Math.abs(switched[1] - (positions.get(name) ?? 0)) < 3, JSON.stringify(switched))
        assert(switched[0] < 3000)
        console.log(name, 'switch ms / scrollTop / groups', switched, await stats(false))
        await wheel()
      }
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.live')
      await page.keyboard.press('Control+Home')
      await page.keyboard.insertText('新增')
      await page.keyboard.press('Control+z')
      await page.keyboard.press('Control+e')
      await page.waitForSelector('.paper.read h1')
      assert.equal(await doc.locator('h1').innerText(), '记录')
      assert.equal(await doc.locator('.codebox').count(), 600)
    }
    console.log(
      'calls',
      await page.evaluate(() => calls.filter((c) => c.op === 'browserOpen').length),
      'requests',
      requests,
    )
  } else {
    await link.click({ button: 'right' })
    const external = page.getByText('在系统浏览器打开', { exact: true })
    await external.click()
    assert.equal(await page.evaluate(() => calls.find((c) => c.op === 'launch')?.path), url + '/1')
    assert.equal(await browser.count(), 0)
    await link.click()
    await browser.locator('.paneTab').filter({ hasText: '参考页/1' }).waitFor({ timeout: 15000 })
    await doc.locator('a').nth(1).click()
    await browser.locator('.paneTab').filter({ hasText: '参考页/2' }).waitFor({ timeout: 10000 })
    assert.equal(await browser.count(), 1)
    await delay(300)
    assert.equal(await page.evaluate(() => calls.filter((c) => c.op === 'browserOpen').length), 2)
    assert.deepEqual(
      requests.filter((r) => /^\/[12]$/.test(r)),
      ['/1', '/2'],
    )
    const library = page.locator('.library')
    const x = async (loc) => (await loc.boundingBox()).x
    await drag(doc.locator('.paneTab'), library, 0.5, 0.2)
    assert(
      (await x(doc.locator('.center'))) < (await x(library)),
      'drop on the file tree exchanges positions',
    )
    assert((await x(library)) < (await x(browser)))
    await drag(doc.locator('.paneTab'), library, 0.5, 0.6)
    assert((await x(library)) < (await x(doc.locator('.center'))))
    await drag(page.locator('.library header strong'), browser, 0.15, 0.5)
    await browser.locator('.library.left').waitFor()
    await drag(doc.locator('.outline header strong'), browser, 0.28, 0.5)
    await browser.locator('.outline.left').waitFor()
    const left = async (s) => (await browser.locator(s).boundingBox()).x
    assert((await left('.library')) < (await left('.outline')))
    await drag(browser.locator('.outline header strong'), browser, 0.055, 0.5)
    assert((await left('.outline')) < (await left('.library')))
    await browser.locator('.heading').nth(3).locator('button').last().click()
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop > 500)
    await shot('split-dock')
    const divider = page.locator('.split > i.row')
    const initial = await divider.boundingBox()
    await page.mouse.move(initial.x + initial.width / 2, initial.y + 100)
    await page.mouse.down()
    await page.mouse.move(initial.x + initial.width / 2 + 90, initial.y + 100, { steps: 8 })
    await page.mouse.up()
    await delay(120)
    const ratio = await divider.boundingBox()
    assert(Math.abs(ratio.x - initial.x - 90) < 2)
    await drag(browser.locator('.paneTab'), doc.locator('.center'), 0.5, 0.96, true)
    assert((await x(browser)) > (await x(doc)))
    for (const [dx, dy] of [
      [0.5, 0.96],
      [0.5, 0.065],
      [0.02, 0.5],
      [0.98, 0.5],
      [0.5, 0.5],
    ]) {
      const before = (await x(browser)) < (await x(doc))
      await drag(browser.locator('.paneTab'), doc.locator('.center'), dx, dy)
      assert.equal(await page.locator('.split > i.column').count(), 0, 'no edge may resplit a pane')
      assert.equal(await page.locator('.paneSlot').count(), 2)
      assert.deepEqual(await divider.boundingBox(), ratio)
      assert.notEqual((await x(browser)) < (await x(doc)), before)
    }
    await shot('split-swap')
    assert.equal(await page.evaluate(() => calls.filter((c) => c.op === 'browserOpen').length), 2)
    await page.keyboard.press('Control+s')
    await delay(550)
    await app.quit()
    app = await launch([], profile)
    await app.page.locator('.pane:has(.browserRoot) .outline.left').waitFor()
    await app.page.locator('.pane:has(.browserRoot) .library.left').waitFor()
    await app.page.locator('.split > i.row').waitFor()
    await app.page.locator('.pane:has(.browserRoot) .closePane').click()
    await app.page.locator('.library').waitFor()
    await app.page.locator('.outline').waitFor()
    assert.equal(await app.page.locator('.pane').count(), 1)
    assert.deepEqual(app.errors, [])
  }
  assert.deepEqual(errors, [])
  console.log('PASS splitFlow')
} finally {
  await app?.quit()
  server.close()
}
