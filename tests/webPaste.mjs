import { launch, root } from './driver.mjs'
import { chromium, _electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { requireClipboardBackup } from './qaRuntime.mjs'

requireClipboardBackup(import.meta.url)
const tag = process.env.JUNMD_PASTE_TAG || 'JunMD-test-' + Date.now()
assert.match(tag, /^JunMD-test-[0-9]+$/)
const images = [1, 2].map((i) => path.join(root, tag + '-' + i + '.png'))
for (const file of images)
  fs.writeFileSync(
    file,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  )
const stress = process.env.JUNMD_PASTE_STRESS === '1'
const lead = tag + ' 中文 ' + (stress ? '正文与标点，图片在后。'.repeat(500) : '')
if (stress) {
  const png = new PNG({ width: 3840, height: 2160 })
  png.data.fill(255)
  let seed = 65383
  for (let i = 0; i < png.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    png.data[i] = seed >>> 24
  }
  fs.writeFileSync(images[0], PNG.sync.write(png, { colorType: 2, filterType: 0, deflateLevel: 1 }))
  console.log('4K PNG bytes', fs.statSync(images[0]).size, 'lead length', lead.length)
}
const text = lead + '〔图 1〕\n第二行 〔图 2〕'
const parts = [lead, '\n第二行 ', '']
const html = '<b>' + lead + '</b><img src="junmd-image-0-src"><br>第二行 <img src="junmd-image-1-src">'
const app = await launch([], tag)
let browser
try {
  const electron = process.env.JUNMD_BROWSER === 'electron'
  if (electron) {
    browser = await _electron.launch({
      executablePath: path.join(root, 'paste-electron/node_modules/electron/dist/electron.exe'),
      args: [path.resolve('tests/pasteWindow.cjs'), '--user-data-dir=' + path.join(root, tag + '-desktop')],
    })
  } else {
    browser = await chromium.launch({
      channel: process.env.JUNMD_BROWSER || 'chrome',
      headless: false,
      args: ['--no-first-run', '--disable-backgrounding-occluded-windows'],
    })
  }
  const page = electron ? await browser.firstWindow() : await browser.newPage()
  console.log(electron ? 'Electron' : browser.version())
  const fields = {
    chat: '<div role="textbox" aria-multiline="true" class="ProseMirror" contenteditable></div>',
    repeat: '<div contenteditable></div>',
    textarea: '<textarea></textarea>',
    busy: '<div role="textbox" aria-multiline="true" contenteditable></div>',
    quick: '<textarea></textarea>',
    holdCtrl: '<textarea></textarea>',
    draft: '<div contenteditable>已有草稿</div>',
    prefetch: '<textarea></textarea>',
    initializing: '<div role="textbox" aria-multiline="false" contenteditable></div>',
    rapid: '<textarea></textarea><textarea></textarea>',
    replace: '<div role="textbox" aria-multiline="false" contenteditable></div><textarea></textarea>',
    single: '<input>',
    password: '<input type="password">',
    inline: '<div contenteditable></div>',
    blank: '<textarea></textarea>',
    readonly: '<div tabindex="0"></div>',
    switch: '<textarea></textarea><textarea></textarea>',
    rich: '<div contenteditable></div>',
  }
  const modes = stress ? ['chat', ...Array(9).fill('repeat'), 'inline', 'blank'] : Object.keys(fields)
  for (const mode of modes) {
    await page.setContent('<title>' + tag + '</title>' + fields[mode])
    await page.evaluate((mode) => {
      window.events = []
      const dst = document.body.firstElementChild
      // A busy renderer may not ask OLE for files until after both keys are up.
      document.onkeydown = (e) => {
        if (mode === 'busy' && !events.length && e.ctrlKey && e.code === 'KeyV') {
          const until = performance.now() + 120
          while (performance.now() < until) {}
        }
      }
      document.onpaste = (e) => {
        const d = e.clipboardData
        events.push({
          types: [...d.types],
          files: [...d.files].map((f) => f.name),
          text: d.getData('text/plain'),
          ms: Math.round(performance.now()),
        })
        if (!['inline', 'blank', 'rich'].includes(mode) && d.files.length) e.preventDefault()
        if (mode === 'initializing' && d.files.length)
          setTimeout(() => dst.setAttribute('aria-multiline', 'true'), 85)
        if (mode === 'switch') setTimeout(() => dst.nextElementSibling.focus(), 40)
        if (mode === 'replace') setTimeout(() => dst.nextElementSibling.focus(), 30)
        if (mode === 'rapid' && !d.files.length) setTimeout(() => dst.nextElementSibling.focus(), 0)
      }
      dst.focus()
      if (mode === 'draft') getSelection().collapse(dst, 1)
    }, mode)
    await page.bringToFront()
    if (mode !== 'repeat')
      await app.rpc('copy', { images, text, html, parts, kind: mode === 'rich' ? 'rich' : 'both' })
    const hold = mode === 'quick' ? '0' : mode === 'busy' ? '20' : process.env.HOLD || '65'
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-File', 'tests/webPaste.ps1', tag, hold, mode],
      { stdio: 'inherit', windowsHide: true },
    )
    await app.delay(1050)
    const got = await page.evaluate(() => ({
      events,
      imgs: document.images.length,
      value: document.body.firstElementChild.value ?? document.body.innerText,
      second: document.body.firstElementChild.nextElementSibling?.value,
    }))
    const [first, second] = got.events
    assert.ok(first, mode + ' paste missing')
    assert.deepEqual(first.files, mode === 'rich' ? [] : images.map((f) => path.basename(f)), mode + ' files')
    if (mode === 'rapid') {
      assert.equal(got.events.length, 4)
      assert.deepEqual(got.events[2].files, first.files)
      assert.equal(got.value, text)
      assert.equal(got.second, text)
    } else if (
      [
        'chat',
        'repeat',
        'textarea',
        'busy',
        'quick',
        'holdCtrl',
        'draft',
        'prefetch',
        'initializing',
      ].includes(mode)
    ) {
      assert.equal(got.events.length, 2, mode + ' second event')
      assert.equal(second.text, text)
      assert.deepEqual(second.files, [])
      assert.equal(got.value.trim(), (mode === 'draft' ? '已有草稿' : '') + text)
    } else {
      assert.equal(got.events.length, 1, mode + ' unexpected paste')
      if (mode === 'inline' || mode === 'rich') {
        assert.equal(got.imgs, 2)
        assert.equal(got.value.trim(), parts.join('').trim())
        if (mode === 'rich') assert.ok(first.types.includes('text/html'))
      } else if (mode === 'blank') assert.equal(got.value.trim(), text)
      else assert.equal(got.value, '')
      if (mode === 'switch' || mode === 'replace') assert.equal(got.second, '')
    }
    console.log('PASS', mode, second ? second.ms - first.ms + ' ms' : 'one event')
  }
} finally {
  await browser?.close()
  await app.quit()
}
