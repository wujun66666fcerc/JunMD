import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const failures = []
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
for (const first of ['paste', 'copy']) {
  const dir = fs.mkdtempSync(path.join(root, 'copy-image-'))
  const src = path.join(dir, '原稿.md'),
    dest = path.join(dir, '归档', '副本.md')
  const profile = path.join(dir, 'profile')
  fs.writeFileSync(src, '首行')
  fs.mkdirSync(path.dirname(dest))
  const { page, delay, quit, errors } = await launch([src], path.relative(root, profile))
  const key = (k) => page.keyboard.press(k)
  const writer = page.locator('.writer')
  try {
    await page.waitForSelector('.paper.read')
    await key('Control+/')
    await writer.waitFor()
    await key('Control+End')
    await page.evaluate(
      ([dest, first]) => {
        const v = chrome.webview,
          send = v.postMessage.bind(v)
        v.postMessage = (m) => {
          if (m.op === 'destination') {
            v.dispatchEvent(
              new MessageEvent('message', { data: { id: m.id, result: { path: dest, hash: '' } } }),
            )
            return
          }
          if (!window.resume && m.op === (first === 'paste' ? 'image' : 'save')) {
            window.resume = () => send(m)
            return
          }
          send(m)
        }
      },
      [dest, first],
    )
    const copy = () => key('Control+Shift+s')
    const paste = () =>
      page.evaluate((png) => {
        const dt = new DataTransfer()
        dt.setData('text/html', '<img alt="图" src="data:image/png;base64,' + png + '">')
        document.activeElement.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        )
      }, png)
    await (first === 'paste' ? paste() : copy())
    await page.waitForFunction(() => window.resume !== undefined)
    await (first === 'paste' ? copy() : paste())
    await delay(450)
    await page.evaluate(() => window.resume())
    await page.waitForFunction(() => document.querySelector('.writer')?.value.includes('img/jun-'))
    await page.waitForSelector('.filename[data-save-state=saved]', { timeout: 5500 })
    await delay(650)
    const value = await writer.inputValue()
    const link = value.match(/img\/jun-\w+\.png/)[0]
    const img = path.join(path.dirname(dest), link)
    assert.equal(fs.readFileSync(src, 'utf8'), '首行')
    assert.equal(fs.readFileSync(dest, 'utf8').replaceAll('\r\n', '\n'), value)
    const records = Object.values(
      JSON.parse(fs.readFileSync(path.join(profile, 'workspace.json'), 'utf8')).records,
    )
    const assets = records.find((m) => m.path === dest).assets
    const ok = fs.existsSync(img) && fs.readFileSync(img).equals(Buffer.from(png, 'base64'))
    const recorded = assets.length === 1 && assets[0].path === img
    console.log(first, 'first, image present next to copy:', ok, 'correct workspace path:', recorded)
    if (!ok || !recorded) failures.push(first)
    if (ok) {
      await key('Control+/')
      await page.waitForFunction(() => document.querySelector('.paper.read .photo img')?.naturalWidth === 1)
    }
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
assert.deepEqual(failures, [])
