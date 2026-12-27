import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'code-lines-')),
  file = path.join(dir, '逐行编辑.md')
const wrap = (body, head = '~~~js') => head + '\n' + body + '\n' + head.slice(0, 3)
fs.writeFileSync(file, wrap('').replaceAll('\n', '\r\n'))
const { page, quit, shot, delay, errors } = await launch([file], path.basename(dir) + '/profile')
const live = page.locator('.paper.live'),
  pre = live.locator('pre').first()
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(50)
}
const saved = async (expected) => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  const bytes = fs.readFileSync(file, 'utf8')
  assert.equal(bytes.replaceAll('\r\n', '\n'), expected)
  assert.ok(!bytes.includes('\u200b'))
}
const reset = async (value) => {
  await key('Control+/')
  await page.locator('.writer').fill(value)
  await delay(70)
  await key('Control+/')
  await key('Control+e')
  await live.waitFor({ timeout: 2400 })
}
const metrics = (el) => {
  const css = getComputedStyle(el)
  const box = el.getBoundingClientRect(),
    line = parseFloat(css.lineHeight),
    top = parseFloat(css.paddingTop)
  const s = getSelection(),
    range = s.rangeCount ? s.getRangeAt(0) : null,
    rect = range?.getBoundingClientRect()
  return {
    rows: Math.round((box.height - top - parseFloat(css.paddingBottom)) / line),
    height: rect?.height,
    inside: el.contains(s.focusNode),
    row: rect && Math.floor((rect.top + rect.height / 2 - box.top - top) / line),
    x: rect && Math.round(rect.left - box.left - parseFloat(css.paddingLeft)),
  }
}
async function check(rows, row = rows - 1) {
  const m = await pre.evaluate(metrics)
  assert.equal(m.rows, rows, JSON.stringify(m))
  assert.ok(m.inside && m.height > 0 && m.row === row, JSON.stringify(m))
  return m
}
const clickRow = async (n, x = 50, el = pre, clickCount = 1) => {
  const pos = await el.evaluate((e, n) => {
    const b = e.getBoundingClientRect(),
      c = getComputedStyle(e)
    return [b.x, b.y + parseFloat(c.paddingTop) + (n + 0.5) * parseFloat(c.lineHeight)]
  }, n)
  await page.mouse.click(pos[0] + x, pos[1], { clickCount })
  await delay(100)
}
const paste = (value) =>
  page.evaluate((value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, value)
try {
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  await pre.click()
  await key('a')
  await check(1)
  await key('Enter')
  await saved(wrap('a\n'))
  const second = await check(2)
  assert.ok(Math.abs(second.x) < 2)
  await shot('code-newline')
  await key('b')
  await check(2)
  await saved(wrap('a\nb'))
  await key('Control+z')
  await check(2)
  await key('Control+y')
  await check(2)
  await key('Enter')
  await key('Shift+Enter')
  await check(4)
  await saved(wrap('a\nb\n\n'))
  await key('ArrowUp')
  await check(4, 2)
  await key('ArrowDown')
  await check(4)
  await key('Backspace')
  await check(3)
  await key('Control+e')
  const reading = page.locator('.paper.read pre').first()
  assert.equal((await reading.evaluate(metrics)).rows, 3)
  await clickRow(2, 52, reading, 2)
  await check(3)
  await key('c')
  await saved(wrap('a\nb\nc'))
  console.log('PASS geometry, undo/redo, consecutive Enter, arrows, re-enter last blank')
  await reset(wrap('a\n\nb'))
  await clickRow(0)
  await key('End')
  for (const [direction, row] of [
    ['Right', 1],
    ['Right', 2],
    ['Left', 1],
    ['Left', 0],
  ]) {
    await key('Arrow' + direction)
    await check(3, row)
  }
  await key('Shift+ArrowRight')
  await key('Shift+ArrowRight')
  await page.keyboard.insertText('-')
  await saved(wrap('a-b'))
  await reset('前\n\n后\n\n' + wrap(''))
  await live.locator('p').first().click()
  await key('End')
  await key('ArrowRight')
  await key('ArrowRight')
  await key('k')
  await saved('前\n\nk后\n\n' + wrap(''))
  for (const [arrow, end] of [
    ['Right', true],
    ['Left', false],
  ]) {
    await reset('前面\n\n\n后方')
    await live
      .locator('p')
      .nth(end ? 0 : 1)
      .click()
    await key(end ? 'End' : 'Home')
    for (let i = 0; i < 4; i++) await key('Shift+Arrow' + arrow)
    await page.keyboard.insertText('-')
    await saved(end ? '前面-方' : '前-后方')
    await key('Control+z')
    await saved('前面\n\n\n后方')
  }
  console.log('PASS horizontal motion and shift-selection across empty code and prose rows')
  await reset(wrap('const x = 1'))
  await pre.click()
  await key('Home')
  await key('Enter')
  await check(2)
  await saved(wrap('\nconst x = 1'))
  await key('Backspace')
  await check(1)
  await key('End')
  await key('Enter')
  await check(2)
  await clickRow(0, 21)
  await key('Home')
  await key('Backspace')
  await saved(wrap('const x = 1\n'))
  await clickRow(1)
  await key('Delete')
  await saved(wrap('const x = 1\n'))
  await key('Backspace')
  await key('Delete')
  await saved(wrap('const x = 1'))
  await key('Home')
  await key('Delete')
  await saved(wrap('onst x = 1'))
  await key('End')
  await key('Enter')
  await key('Control+a')
  await page.keyboard.insertText('替换')
  await saved(wrap('替换'))
  console.log('PASS syntax highlight, mouse, literal boundaries, local select all')
  const sample = '/* alpha\n\n中🙂文\n\n*/\n'
  await reset(wrap(sample))
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'copy') return send(m)
      window.copiedCode = m.text
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
    }
  })
  await live.locator('[data-act="code"]').click()
  assert.equal(await page.evaluate(() => window.copiedCode), sample)
  await clickRow(1)
  await check(6, 1)
  await key('k')
  await saved(wrap(sample.replace('\n\n', '\nk\n')))
  await key('Control+z')
  await check(6, 1)
  await clickRow(3)
  await page.keyboard.insertText('🌳')
  await saved(wrap(sample.replace('文\n\n', '文\n🌳\n')))
  await key('Control+z')
  await clickRow(2)
  await key('End')
  await key('Backspace')
  await key('Backspace')
  await saved(wrap(sample.replace('中🙂文', '中')))
  console.log('PASS multiline highlighted token, CJK, grapheme and copy payload')
  for (const header of ['~~~', String.fromCharCode(96).repeat(3) + 'python']) {
    await reset(header + '\n' + header.slice(0, 3))
    await pre.click()
    await key('Enter')
    await check(2)
    await key('z')
    await saved(wrap('\nz', header))
    await key('Control+z')
    await key('Control+z')
    await saved(header + '\n' + header.slice(0, 3))
  }
  await reset(wrap('  x'))
  await pre.click()
  await key('End')
  await key('Enter')
  await check(2)
  await key('y')
  await saved(wrap('  x\n  y'))
  console.log('PASS adjacent fences and indent')
  await reset('    first')
  const indent = live.locator('.mdLiteral')
  await indent.click()
  await key('End')
  await key('Enter')
  const indented = await indent.evaluate(metrics)
  assert.ok(indented.inside && indented.rows === 2, JSON.stringify(indented))
  await key('j')
  await saved('    first\n    j')
  await reset(wrap('flowchart TD\nA-->B', '~~~mermaid'))
  const notation = live.locator('.mdBlock .notation')
  if (!(await notation.isVisible())) await live.locator('[data-act=diagramEdit]').click()
  await clickRow(2, 29, notation)
  await key('End')
  await key('Enter')
  const cursor = await notation.evaluate(metrics)
  assert.ok(cursor.height > 0 && cursor.row === 3, JSON.stringify(cursor))
  await saved(wrap('flowchart TD\nA-->B\n', '~~~mermaid'))
  await key('Control+a')
  await page.keyboard.insertText('graph LR')
  await saved(wrap('graph LR', '~~~mermaid'))
  console.log('PASS indented code and Mermaid source retain caret and selection')
  await reset('~~~js\nfirst')
  await pre.click()
  await key('End')
  await key('Enter')
  await check(2)
  await key('Enter')
  await check(3)
  await key('x')
  await saved('~~~js\nfirst\n\nx')
  await paste('\r\nfoo\r\n')
  await delay(110)
  await check(5)
  await saved('~~~js\nfirst\n\nx\nfoo\n')
  console.log('PASS unclosed fence and clipboard line ending')
  await reset(wrap('x'))
  await pre.click()
  await key('End')
  await key('Enter')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'han', selectionStart: 3, selectionEnd: 3 })
  await cdp.send('Input.insertText', { text: '汉' })
  await saved(wrap('x\n汉'))
  await key('Enter')
  await cdp.send('Input.imeSetComposition', { text: 'qu', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await delay(90)
  await check(3)
  await key('z')
  await saved(wrap('x\n汉\nz'))
  await reset(wrap(''))
  await pre.click()
  const start = performance.now()
  for (const letter of 'abcdefghij') {
    await page.keyboard.press(letter)
    await page.keyboard.press('Enter')
  }
  await check(11)
  console.log('PASS fast input (20 keys in ms)', Math.round(performance.now() - start))
  await saved(wrap('abcdefghij'.split('').join('\n') + '\n'))
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    wrap('abcdefghij'.split('').join('\n') + '\n').replaceAll('\n', '\r\n'),
  )
  assert.deepEqual(errors, [])
  console.log('PASS WebView IME commit and cancel')
} catch (e) {
  await shot('lines-failed')
  console.log(
    await live
      .evaluate((el) => [
        el.querySelector('pre')?.innerHTML.slice(-230),
        getSelection()?.focusNode?.parentElement.outerHTML.slice(0, 140),
      ])
      .catch(() => null),
  )
  throw e
} finally {
  await quit()
}
