import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'

// No empty buffer from a failed read may ever become an undo target.
// Also cover a real, intentionally empty document as a positive control.
for (const test of ['cold', 'open', 'empty']) {
  const dir = fs.mkdtempSync(path.join(root, 'missing-undo-'))
  const file = path.join(dir, '样稿.md'),
    moved = path.join(dir, '移动后.md')
  const profile = path.basename(dir) + '/data'
  const original = '\ufeff松间明月\r\n\r\n石上清泉\n'
  fs.writeFileSync(file, test === 'empty' ? '' : original)
  let app = await launch([file], profile)
  try {
    await app.page.waitForSelector('.paper.read')
    if (test === 'cold') {
      await app.delay(750)
      await app.quit()
      fs.renameSync(file, moved)
      app = await launch([], profile)
      await app.page.locator('.problem').waitFor()
    }
    const { page, delay, errors } = app
    if (test === 'open') {
      fs.renameSync(file, moved)
      await page.evaluate(
        (file) =>
          chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { action: 'files', data: [file] } }),
          ),
        file,
      )
      await delay(850)
    }
    if (test === 'empty') fs.writeFileSync(file, original)
    else fs.renameSync(moved, file)
    await page.waitForSelector('.paper.read p')
    await page.locator('.problem').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+/')
    const writer = page.locator('.writer')
    await writer.waitFor()
    await page.keyboard.press('Control+z')
    if (test === 'empty') {
      assert.equal(await writer.inputValue(), '')
      await page.keyboard.press('Control+y')
    }
    await delay(2600)
    const result = [await writer.inputValue(), fs.readFileSync(file, 'utf8')]
    console.log(
      test,
      'after undo and autosave, editor/disk lengths',
      result.map((s) => s.length),
    )
    assert.deepEqual(result, [original.slice(1).replaceAll('\r\n', '\n'), original])
    assert.deepEqual(errors, [])
  } finally {
    await app.quit()
  }
}
