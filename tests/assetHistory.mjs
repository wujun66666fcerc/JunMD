import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, rewriteSample, root } from './driver.mjs'
const failures = []
const png = fs.readFileSync('.build/app/ui/mark.png').toString('base64')
for (const mode of ['external', 'draft', 'redo', 'undo', 'literal', 'pasted', 'modified']) {
  const dir = fs.mkdtempSync(path.join(root, 'image-history-'))
  const src = path.join(dir, '原稿.md'),
    dest = path.join(dir, '公开', '副本.md')
  const profile = path.join(dir, 'workspace')
  fs.writeFileSync(src, '稿件')
  fs.mkdirSync(path.dirname(dest))
  const { page, quit, errors, delay, shot } = await launch([src], path.relative(root, profile))
  const check = (name, ok) => {
    console.log(ok ? 'PASS' : 'FAIL', mode, name)
    if (!ok) failures.push(mode + ' ' + name)
  }
  const writer = page.locator('.writer')
  const key = (k) => page.keyboard.press(k)
  const disk = (file) => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const save = async () => {
    await key('Control+s')
    await page.waitForSelector('.filename[data-save-state=saved]')
  }
  const paste = () =>
    page.evaluate((png) => {
      const dt = new DataTransfer()
      dt.setData('text/html', '<img alt="图" src="data:image/png;base64,' + png + '">')
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
    }, png)
  let interrupted = false
  try {
    await page.waitForSelector('.paper.read')
    await key('Control+/')
    await writer.waitFor()
    await key('Control+End')
    await paste()
    await page.waitForFunction(() => document.querySelector('.writer').value.includes('img/jun-'))
    await save()
    const full = disk(src)
    const rel = full.match(/img\/jun-\w+\.png/)[0]
    const original = path.join(dir, rel),
      target = path.join(path.dirname(dest), rel)
    const contents = fs.readFileSync(original)
    assert.equal(full, await writer.inputValue())
    if (mode === 'redo' || mode === 'pasted') await key('Control+z')
    else {
      await key('Control+a')
      await page.keyboard.insertText(mode === 'literal' ? '~~~text\n' + full + '\n~~~' : '稿件')
    }
    const plain = await writer.inputValue()
    if (mode !== 'literal') assert.equal(plain, '稿件')
    await page.evaluate((dest) => {
      const native = chrome.webview,
        send = native.postMessage.bind(native)
      native.postMessage = (m) => {
        if (m.op !== 'destination') return send(m)
        native.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, result: { path: dest, hash: '' } } }),
        )
      }
    }, dest)
    await key('Control+Shift+s')
    await page.locator('.filename').filter({ hasText: '副本.md' }).waitFor()
    assert.equal(disk(dest), plain)
    check('no unused image in copy folder', !fs.existsSync(target))
    if (mode === 'external') {
      const one = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      )
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, one)
      await rewriteSample(dest, full)
      await page.waitForFunction((value) => document.querySelector('.writer').value === value, full)
      await key('Control+/')
      await page.waitForFunction(() => document.querySelector('.read .photo img')?.naturalWidth)
      check(
        'external reference belongs to its own folder',
        (await page.locator('.read .photo img').evaluate((img) => img.naturalWidth)) === 1,
      )
      await key('Control+/')
      await writer.waitFor()
      await key('Control+Home')
      await page.keyboard.insertText('正文')
      await key('Control+s')
      await page.waitForSelector('.filename[data-save-state=saved],.problem')
      check(
        'editing text does not try to overwrite an external image',
        disk(dest) === '正文' + full && fs.readFileSync(target).equals(one),
      )
    } else if (mode === 'draft') {
      await key('Control+z')
      assert.equal(await writer.inputValue(), full)
      await delay(650)
      assert.equal(disk(dest), plain)
      assert(!fs.existsSync(target))
      await quit(true)
      interrupted = true
      const app = await launch([], path.relative(root, profile))
      try {
        await app.page.getByRole('button', { name: '恢复编辑' }).click()
        assert.equal(await app.page.locator('.writer:focus').inputValue(), full)
        await app.page.keyboard.press('Control+e')
        await app.page.waitForFunction(() => document.querySelector('.paper .photo img')?.naturalWidth > 10)
        assert.equal(disk(dest), plain)
        assert(!fs.existsSync(target))
        await app.page.keyboard.press('Control+s')
        await app.page.waitForSelector('.filename[data-save-state=saved]')
        check(
          'recovered image saved from draft',
          disk(dest) === full && fs.existsSync(target) && fs.readFileSync(target).equals(contents),
        )
        await app.page.waitForFunction(
          (path) => document.querySelector('.photo')?.dataset.path === path,
          target,
        )
        assert.deepEqual(app.errors, [])
      } finally {
        await app.quit()
      }
    } else if (mode === 'modified') {
      fs.writeFileSync(original, '原图已经换过')
      await key('Control+z')
      assert.equal(await writer.inputValue(), full)
      await key('Control+s')
      await page.waitForSelector('.problem,.filename[data-save-state=saved]')
      check('changed image is not substituted', disk(dest) === plain && !fs.existsSync(target))
      check('edited image untouched', fs.readFileSync(original, 'utf8') === '原图已经换过')
    } else if (mode !== 'literal') {
      if (mode === 'pasted') {
        await key('Control+End')
        await paste()
        await page.waitForFunction(() => document.querySelector('.writer').value.includes('img/jun-'))
      } else await key(mode === 'redo' ? 'Control+y' : 'Control+z')
      const changed = await writer.inputValue()
      if (mode !== 'pasted') assert.equal(changed, full)
      await save()
      const referenced = path.join(path.dirname(dest), changed.match(/img\/jun-\w+\.png/)[0])
      check(
        'image in destination on restore',
        fs.existsSync(referenced) && fs.readFileSync(referenced).equals(contents),
      )
      check('literal Markdown bytes', disk(dest) === changed)
      await key('Control+/')
      await page.waitForSelector('.paper.read')
      await delay(600)
      check(
        'visible on screen',
        await page
          .locator('.paper .photo img')
          .evaluateAll((images) => images.length === 1 && images[0].naturalWidth > 10),
      )
      if (process.argv.includes('--shots')) await shot('history-' + mode)
    }
    check(
      'source untouched',
      disk(src) === full && (mode === 'modified' || fs.readFileSync(original).equals(contents)),
    )
    assert.deepEqual(errors, [])
  } finally {
    if (!interrupted) await quit()
  }
}
assert.deepEqual(failures, [])
