import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { launch, root } from './driver.mjs'
import { requireClipboardBackup } from './qaRuntime.mjs'

requireClipboardBackup(import.meta.url)
const dir = fs.mkdtempSync(path.join(root, 'objects-'))
const file = path.join(dir, '图文编辑.md')
const photoPath = path.join(dir, '图例.png')
// Generate a repeatable, large screenshot-sized PNG without copying any user assets.
const int = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const chunk = (name, data) => {
  const buf = Buffer.concat([Buffer.from(name), data])
  return Buffer.concat([int(data.length), buf, int(crc32(buf))])
}
const w = 3840,
  h = 2160,
  raw = Buffer.alloc(h * (3 * w + 1))
let seed = 65383
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const i = y * (3 * w + 1) + 1 + 3 * x
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const c = y > h * 0.65 ? (seed >>> 24) & 63 : 0
    raw[i] = Math.floor(191 - (150 * x) / w) + c
    raw[i + 1] = Math.floor(177 - (90 * y) / h) + c
    raw[i + 2] = Math.floor(183 - (52 * x) / w) + c
  }
const png = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.concat([int(w), int(h), Buffer.from([8, 2, 0, 0, 0])])),
  chunk('IDAT', deflateSync(raw, { level: 1 })),
  chunk('IEND', Buffer.alloc(0)),
])
fs.writeFileSync(photoPath, png)
const picture = '![大图|278](<图例.png>)'
const source = [
  '# 图片与排版',
  '在此之前的文字。',
  picture,
  '在此之后的文字。',
  '~~~js\nconsole.log("hello")\n~~~',
  '$$x^2+y^2$$',
  '| 项目 | 数量 |\n| --- | ---: |\n| 示例 | 19 |',
  '~~~mermaid\nflowchart LR\nA-->B\n~~~',
  '## 章节\n\n滚动段落。\n\n'.repeat(125),
].join('\n\n')
fs.writeFileSync(file, source)
const { page, delay, quit, rpc, shot, errors } = await launch([file], path.basename(dir) + '/data')
const pic = page.locator('.paper .photo').first()
const sc = page.locator('.preview .scroll')
const top = () => sc.evaluate((el) => el.scrollTop)
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(125)
}
const edge = async (side, twice = true) => {
  const r = await pic.boundingBox()
  const x = side === 'right' ? r.x + r.width + 20 : r.x - 16
  await page.mouse.click(x, r.y + r.height / 2, { clickCount: twice ? 2 : 1 })
  await delay(120)
  return page.evaluate(() => {
    const n = getSelection().focusNode?.parentElement
    return [n?.closest('section')?.dataset.from, n?.dataset.run, n?.className]
  })
}
const labels = () =>
  page.locator('.menu button').evaluateAll((els) => els.map((e) => e.firstChild.textContent))
const menu = async (node) => {
  await node.click({ button: 'right' })
  await delay(60)
  const names = await labels()
  await key('Escape')
  return names
}
const clipboard = () =>
  JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-STA',
        '-NoProfile',
        '-Command',
        `
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$c=[Windows.Forms.Clipboard]
$i=$c::GetImage()
$d=$c::GetDataObject()
$p=$d.GetData('PNG',$false)
$html=$c::GetText([Windows.Forms.TextDataFormat]::Html)
@{plain=$c::GetText();width=$i.Width;png=$p.Length;files=$c::GetFileDropList().Count;html=$html.Contains('<table');embedded=$html.Contains('src="data:image/png;base64,');placeholder=$html.Contains('junmd-image-0-src')}|ConvertTo-Json -Compress`,
      ],
      { encoding: 'utf8', timeout: 8000 },
    ),
  )
const read = async () => {
  if (await page.locator('.live').count()) await key('Control+e')
  await sc.evaluate((n) => (n.scrollTop = 0))
  await delay(290)
}
const select = async (mixed) => {
  await page.evaluate((mixed) => {
    const paragraphs = document.querySelectorAll('.paper p')
    const r = document.createRange()
    r.setStartBefore(paragraphs[0].firstChild)
    r.setEndAfter((mixed ? paragraphs[2] : paragraphs[0]).lastChild)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
  }, mixed)
  await page
    .locator('.paper p')
    .first()
    .click({ position: { x: 22, y: 12 }, button: 'right' })
  await delay(80)
  return labels()
}
const command = async (selector, label) => {
  const obj = page.locator(selector).first()
  await obj.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(140)
  await page.mouse.move(90, 26)
  const button = page.getByRole('button', { name: label, exact: true }).first()
  // Distinguish a lost hover from a missing command, without logging content.
  const trace = await obj.evaluateHandle((el) => {
    const moves = []
    function record(e) {
      const target = e.target.closest('.formula,.photo,.wide,.codebox,.diagram,.objectCopy')
      moves.push([e.clientX, e.clientY, target?.className, el.contains(e.target)])
      if (moves.length > 8) moves.shift()
    }
    document.addEventListener('pointermove', record, true)
    return { moves, end: () => document.removeEventListener('pointermove', record, true) }
  })
  try {
    await obj.hover()
    await button.waitFor()
  } catch (error) {
    console.error('Hover mismatch', selector, await obj.boundingBox(), await trace.evaluate((t) => t.moves))
    throw error
  } finally {
    await trace.evaluate((t) => t.end())
    await trace.dispose()
  }
  if (label === '复制表格') {
    const bounds = await obj.boundingBox(),
      b = await button.boundingBox()
    assert(b.x + b.width <= bounds.x || b.x >= bounds.x + bounds.width || b.y + b.height <= bounds.y)
    await shot('object-table')
  }
  await button.click()
  await button.locator('xpath=self::*[@data-copied]').waitFor()
  await delay(270)
  return clipboard()
}
const measure = async () => {
  await page.evaluate(() => {
    window.timing = []
    let prev = performance.now()
    function sample() {
      const now = performance.now()
      window.timing.push(now - prev)
      prev = now
      window.raf = requestAnimationFrame(sample)
    }
    sample()
  })
  const at = performance.now()
  await page.keyboard.press('Control+x')
  await page.waitForFunction(() => !document.querySelector('.photo'), null, { timeout: 8000 })
  const cut = Math.round(performance.now() - at)
  await delay(200)
  const maxFrame = await page.evaluate(() => {
    cancelAnimationFrame(window.raf)
    return Math.round(Math.max(...window.timing))
  })
  assert.equal(await pic.count(), 0)
  console.log('Cut PNG', png.length, 'bytes, visible change', cut, 'ms, longest frame', maxFrame, 'ms')
}
try {
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth === 3840)
  await delay(200)

  const rect = await sc.boundingBox()
  const sx = rect.x + 3
  const sy = rect.y + 63
  // Plain clicks never jump. Double-clicking unused space is tested in blankEdit.mjs.
  for (let i = 0; i < 3; i++) await page.mouse.click(sx, sy)
  assert.equal(await top(), 0)
  assert.equal(await page.locator('.live').count(), 0)
  assert.deepEqual(await menu(page.locator('.codebox pre')), ['粘贴'])
  const items = await menu(pic)
  assert.deepEqual(items, [
    '复制图片',
    '剪切图片',
    '在文件资源管理器中打开',
    '恢复原始尺寸',
    '适应栏宽',
    '粘贴',
  ])
  console.log('PASS single clicks in read margin and object menus')
  assert.equal((await edge('right'))[1], String(picture.length))
  await pic.evaluate((el) => {
    const style = getComputedStyle(el, '::after')
    if (parseInt(style.width) < 2 || style.content === 'none') throw Error('missing right caret')
  })
  await shot('object-caret')
  await key('Backspace')
  assert.equal(await pic.count(), 0)
  await key('Control+z')
  await read()
  assert.equal((await edge('left'))[1], '0')
  await pic.evaluate((el) => {
    if (getComputedStyle(el, '::before').content === 'none') throw Error('missing left caret')
  })
  await key('ArrowRight')
  assert(await pic.evaluate((el) => el.classList.contains('edgeAfter')))
  await key('ArrowLeft')
  await key('Delete')
  assert.equal(await pic.count(), 0)
  await key('Control+z')
  await sc.evaluate((el) => (el.scrollTop = 1550))
  await delay(200)
  const before = await top()
  await page.mouse.click(sx, sy)
  await delay(140)
  assert(Math.abs(before - (await top())) < 3)
  await page.mouse.dblclick(sx, sy)
  await delay(140)
  assert(Math.abs(before - (await top())) < 100)
  await read()
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), source)
  console.log('PASS both edge carets, arrows, backward/forward delete, undo and live margin')
  await pic.click()
  const box = await page.locator('[data-corner="se"]').boundingBox()
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.down()
  const widths = []
  for (const dy of [-47, -45, -44, -41]) {
    await page.mouse.move(box.x + 85, box.y + 5 + dy)
    widths.push(Math.round((await pic.boundingBox()).width))
  }
  assert(widths[0] > 300 && widths.at(-1) - widths[0] <= 4)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(Math.round((await pic.boundingBox()).width), 278)
  const start = await pic.boundingBox()
  await page.mouse.move(start.x + 45, start.y + 50)
  await page.mouse.down()
  await page.mouse.move(rect.x + 120, rect.y + rect.height - 46, { steps: 14 })
  const t = await top()
  await delay(760)
  const down = await top()
  assert(down - t > 80)
  await page.mouse.move(rect.x + 120, rect.y + 46, { steps: 7 })
  await delay(630)
  const up = await top()
  assert(down - up > 70)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(180)
  const pos = await top()
  await delay(220)
  assert.equal(await top(), pos)
  assert.equal(await page.locator('.dropLine:visible').count(), 0)
  console.log('PASS continuous widths', widths, 'drag down/up and Escape', down - t, down - up)
  await read()
  await pic.click()
  await measure()
  const pngCut = clipboard()
  assert.equal(pngCut.width, w)
  assert.equal(pngCut.png, png.length)
  assert(pngCut.embedded && !pngCut.placeholder)
  await key('Control+v')
  await pic.waitFor()
  assert.equal(Math.round((await pic.boundingBox()).width), 278)
  await key('Control+z')
  await key('Control+z')
  await read()
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), source)
  console.log('PASS large Ctrl+X, bitmap/PNG, same-document paste, undo')
  await key('Control+e')
  for (let i = 0; i < 4; i++) {
    await pic.click()
    await measure()
    await key('Control+z')
    await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth === 3840)
  }
  await read()
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), source)
  console.log('PASS repeated Ctrl+X, undo and exact disk comparison')
  const jpg = path.join(dir, '剪贴板.jpg')
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 325
    canvas.height = 152
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  fs.writeFileSync(jpg, Buffer.from(data, 'base64'))
  await rpc('copy', { images: [jpg], html: '<img src="junmd-image-0-src">' })
  const converted = clipboard()
  assert.equal(converted.width, 325)
  assert(converted.png > 0 && converted.files === 1)
  await assert.rejects(rpc('copy', { images: [path.join(dir, '已移动的图片.png')] }))
  assert.equal(clipboard().width, 325)
  console.log('PASS JPEG conversion and copy failure preserves clipboard')
  assert.deepEqual(await select(false), ['复制', '粘贴'])
  await page.locator('.menu button').first().click()
  await delay(120)
  assert.equal(clipboard().plain, '在此之前的文字。')
  assert.deepEqual(await select(true), ['复制', '选择性复制…', '粘贴'])
  await page.getByText('选择性复制…', { exact: true }).click()
  assert.deepEqual(await labels(), ['仅复制图片', '仅复制文字', '复制为富文本'])
  await shot('copy-rich-menu')
  await page.getByText('复制为富文本', { exact: true }).click()
  await delay(260)
  const rich = clipboard()
  assert(rich.plain.includes('之前') && rich.plain.includes('之后') && rich.files === 0)
  assert(rich.embedded && !rich.placeholder)
  await select(true)
  await page.getByText('选择性复制…', { exact: true }).click()
  await page.getByText('仅复制文字', { exact: true }).click()
  await delay(100)
  const plain = clipboard()
  assert(plain.plain.includes('之前') && plain.plain.includes('之后') && plain.files === 0)
  await select(true)
  await page.getByText('选择性复制…', { exact: true }).click()
  await page.getByText('仅复制图片', { exact: true }).click()
  await delay(340)
  const pics = clipboard()
  assert.equal(pics.plain, '')
  assert.equal(pics.width, w)
  await select(true)
  await key('Control+c')
  await delay(200)
  const mixed = clipboard()
  assert(mixed.files === 1 && mixed.plain.includes('之前') && mixed.plain.includes('之后'))
  assert(mixed.embedded && !mixed.placeholder)
  await key('Escape')
  console.log('PASS text, mixed and filtered selection menus, Ctrl+C includes both')
  for (const mode of ['read', 'live']) {
    await read()
    if (mode === 'live') await key('Control+e')
    assert.equal((await command('.photo', '复制图片')).width, w)
    assert.equal((await command('.codebox', '复制代码')).plain, 'console.log("hello")')
    assert.equal((await command('.formula', '复制公式')).plain, '$$x^2+y^2$$')
    const table = await command('.wide', '复制表格')
    assert(table.html)
    assert.equal(table.plain.replaceAll('\r', ''), '项目\t数量\n示例\t19')
    assert((await command('.diagram', '复制图表')).plain.includes('flowchart LR'))
    console.log('PASS', mode, 'single-click image, code, equation, TSV + HTML table and Mermaid')
  }
  await read()
  await key('Control+e')
  assert.deepEqual(await select(false), ['复制', '粘贴'])
  await key('Escape')
  assert.deepEqual(await select(true), ['复制', '选择性复制…', '粘贴'])
  await key('Control+x')
  await page.waitForFunction(() => !document.querySelector('.photo'))
  assert.equal(await page.getByText('在此之前的文字。', { exact: true }).count(), 0)
  assert.equal(clipboard().files, 1)
  assert.deepEqual(await labels(), [])
  await key('Control+z')
  await read()
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), source)
  console.log('PASS live menu, mixed Ctrl+X and undo')
  const copied = await command('.wide', '复制表格')
  const expectedTsv = '项目\t数量\n示例\t19'
  assert(copied.plain.replaceAll('\r', '') === expectedTsv && copied.html, '剪贴板已变化，停止表格粘贴测试')
  for (const context of [false, true]) {
    await page.locator('td').first().dblclick()
    await page.locator('.editingCell').waitFor()
    // Another app may replace the system clipboard between copy and paste.
    // Keep unrelated text out of the fixture, logs and failure screenshot.
    await page.evaluate((expected) => {
      window.addEventListener(
        'paste',
        (event) => {
          if (event.clipboardData?.getData('text/plain').replaceAll('\r', '') === expected) return
          event.preventDefault()
          event.stopImmediatePropagation()
          window.foreignPaste = true
        },
        { capture: true, once: true },
      )
    }, expectedTsv)
    if (context) {
      await page.locator('td').first().click({ button: 'right' })
      await page.locator('.menu button').filter({ hasText: /^粘贴/ }).click()
    } else await key('Control+v')
    await page.waitForFunction(() => window.foreignPaste || document.querySelectorAll('tr').length === 3)
    assert(!(await page.evaluate(() => window.foreignPaste)), '粘贴时系统剪贴板内容已变化')
    assert.equal(await page.locator('tr').count(), 3)
    assert.equal((await page.locator('td').first().innerText()).trim(), '项目')
    assert.equal((await page.locator('td').last().innerText()).trim(), '19')
    await key('Control+z')
    await read()
  }
  console.log('PASS table copy back into grid via Ctrl+V and context menu')
  await page.getByRole('button', { name: '打开与新建', exact: true }).click()
  assert.deepEqual(await labels(), ['打开文件', '新建文档'])
  await key('Escape')
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  assert.equal(await page.locator('.top').count(), 0)
  await key('Escape')
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  assert.deepEqual(await page.getByRole('tab').allTextContents(), [
    '常规',
    '快捷键',
    '云端同步',
    '关于与更新',
  ])
  await key('Escape')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  assert.deepEqual(await labels(), ['查找当前文档', '查找与替换', '全库搜索'])
  await key('Escape')
  console.log('PASS toolbar groups')
  await pic.click()
  await key('Control+c')
  await delay(250)
  const listFile = path.join(dir, '截图列表.md')
  fs.writeFileSync(listFile, '- 说明\r\n- 下一项')
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    listFile,
  )
  await page.locator('.paper.read li').first().dblclick()
  await page.locator('.paper.live').waitFor()
  await key('End')
  await key('Enter')
  await key('Tab')
  await key('Control+v')
  await page.waitForFunction(() => document.querySelector('li li .photo img')?.naturalWidth === 3840)
  await key('Control+e')
  await page.waitForFunction(
    () =>
      document.querySelector('.paper.read li li .photo') &&
      document.querySelector('.filename')?.dataset.saveState === 'saved',
  )
  const pasted = fs.readFileSync(listFile, 'utf8').replaceAll('\r', '')
  assert.match(pasted, /^- 说明\n  - !\[[^\n]*\]\([^\n]*图例.png>?\)\n- 下一项$/)
  console.log('PASS native 4K clipboard image in nested item, save and read-back')
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('objects-error')
  throw e
} finally {
  await quit()
}
const afterExit = clipboard()
assert.equal(afterExit.width, w)
assert.equal(afterExit.png, png.length)
console.log('PASS exit retains original PNG and bitmap')
