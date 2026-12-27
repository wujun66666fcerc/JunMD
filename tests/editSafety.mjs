import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'edit-safety-'))
const profile = path.basename(dir) + '/data'
const original = '甲乙丙丁\n\nsecond\n\n- [ ] 事项'
const file = path.join(dir, '选区 甲.md')
fs.writeFileSync(file, original)
const { page, delay, errors, quit, shot } = await launch([file], profile)
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const select = (from, to = from) =>
  writer.evaluate(
    (el, [from, to]) => {
      el.focus()
      el.setSelectionRange(from, to)
    },
    [from, to],
  )
const selection = () => writer.evaluate((el) => [el.selectionStart, el.selectionEnd])
const failures = []
const check = (name, actual, expected) => {
  try {
    assert.deepEqual(actual, expected)
    console.log('PASS', name)
  } catch (e) {
    failures.push(name)
    console.error('FAIL', name, e.message.slice(0, 250))
  }
}
const reset = async () => {
  for (let i = 0; i < 3 && (await writer.inputValue()) !== original; i++) await key('Control+z')
  assert.equal(await writer.inputValue(), original)
}
const button = (name) => page.getByRole('button', { name, exact: true }).first().click()
const paste = (plain, html = '') =>
  page.evaluate(
    ([plain, html]) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', plain)
      if (html) dt.setData('text/html', html)
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
      )
    },
    [plain, html],
  )
try {
  await page.waitForSelector('.paper.read')
  await key('Control+/')
  await writer.waitFor()
  const cdp = await page.context().newCDPSession(page)
  const ime = (text) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  for (const mode of ['raw', 'compare']) {
    if (mode === 'compare') {
      await key('Control+/')
      await button('设置中心')
      await button('源码对照模式')
      await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
      await key('Control+e')
      await writer.waitFor()
    }
    await key('Control+a')
    await key('Control+Home')
    assert.deepEqual(await selection(), [0, 0])
    await key('x')
    check(mode + ' collapsed select all', await writer.inputValue(), 'x' + original)
    await reset()
    await select(1, 3)
    await ime('pin')
    const intercepted = await writer.evaluate((el) => {
      const keys = ['Enter', 'Backspace', ' ', 'Escape', 'Tab', 'b', 'e', 's']
      return keys.filter(
        (key) =>
          !el.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              ctrlKey: ['b', 'e', 's'].includes(key),
              isComposing: true,
              bubbles: true,
              cancelable: true,
            }),
          ),
      )
    })
    check(mode + ' candidate keys', intercepted, [])
    await ime('')
    await delay(70)
    check(mode + ' cancelled preedit', [await writer.inputValue(), await selection()], [original, [1, 3]])
    await reset()
    await select(1, 3)
    await ime('han')
    await cdp.send('Input.insertText', { text: '汉' })
    check(mode + ' commit', await writer.inputValue(), original.replace('乙丙', '汉'))
    await key('Control+z')
    check(mode + ' undo IME', await writer.inputValue(), original)
    await writer.evaluate((el) => el.setSelectionRange(1, 3, 'backward'))
    await key('x')
    await key('Control+z')
    check(
      mode + ' reverse undo',
      await writer.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [1, 3, 'backward'],
    )
    await select(1)
    await key('x')
    await key('Control+End')
    await key('y')
    await key('Control+z')
    check(mode + ' separate undo', await writer.inputValue(), '甲x' + original.slice(1))
    await reset()
    check(mode + ' undo origin', await selection(), [1, 1])
    await select(1)
    await page.keyboard.type('ab')
    await key('Control+z')
    check(mode + ' adjacent typing', await writer.inputValue(), original)
    await key('Control+y')
    check(mode + ' redo', await writer.inputValue(), original.replace('甲', '甲ab'))
    await reset()
    await select(2)
    await key('Control+f')
    await page.locator('.find input').first().fill('second')
    await delay(180)
    if (mode === 'compare') {
      check(
        'compare search highlights both views',
        await page.evaluate(() => {
          const [source] = CSS.highlights.get('source-match') ?? []
          const [hit] = CSS.highlights.get('find-current') ?? []
          return [source?.toString(), hit?.startContainer.data.slice(hit.startOffset, hit.endOffset)]
        }),
        ['second', 'second'],
      )
    }
    await key('Escape')
    check(
      mode + ' find Escape',
      [await writer.evaluate((el) => el === document.activeElement), await selection()],
      [true, [2, 2]],
    )
    if (mode === 'compare') {
      await select(1, 2)
      await page.locator('.paper input[type=checkbox]').click()
      await delay(100)
      check(
        'task check and selection',
        [await writer.inputValue(), await selection()],
        [original.replace('[ ]', '[x]'), [1, 2]],
      )
      await reset()
    }
  }
  async function delayedImage(at) {
    await select(at)
    await page.evaluate(() => {
      delete window.releaseImage
      const send = chrome.webview.postMessage.bind(chrome.webview)
      chrome.webview.postMessage = (m) => {
        if (m.op !== 'image') return send(m)
        window.releaseImage = () => send(m)
        chrome.webview.postMessage = send
      }
    })
    await paste(
      '',
      '<img alt="测试" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=">',
    )
    await page.waitForFunction(() => !!window.releaseImage)
  }
  await delayedImage(1)
  await select(6, 12)
  await key('Control+f')
  const query = page.locator('.find input').first()
  await query.fill('second')
  await page.evaluate(() => window.releaseImage())
  await delay(450)
  const value = await writer.inputValue()
  check(
    'delayed image anchor',
    value.replace(/!\[测试\]\(<img\/jun-\w+\.png>\)/, 'IMG'),
    original.replace('甲', '甲\n\nIMG\n\n'),
  )
  check('preserved later selection', value.slice(...(await selection())), 'second')
  check('preserved find focus', await query.evaluate((el) => el === document.activeElement), true)
  await key('Escape')
  await reset()
  await delayedImage(2)
  await key('Control+h')
  await button('正则表达式')
  await query.fill('[甲丁]')
  await page.locator('.find input').last().fill('文字')
  await page.locator('.find small').getByText('1/2').waitFor()
  await button('全部替换')
  await page.evaluate(() => window.releaseImage())
  await delay(450)
  check(
    'pending image between replacements',
    (await writer.inputValue()).replace(/!\[测试\]\(<img\/jun-\w+\.png>\)/, 'IMG'),
    original.replace('甲乙丙丁', '文字乙\n\nIMG\n\n丙文字'),
  )
  await key('Escape')
  await writer.focus()
  await reset()
  await select(1)
  await paste('一')
  await paste('二')
  await delay(200)
  check('two pastes', await writer.inputValue(), original.replace('甲', '甲一二'))
  await reset()
  await select(1, 3)
  await shot('edit-safety')
  await key('Control+s')
  await delay(200)
  check('disk undo', fs.readFileSync(file, 'utf8'), original)
  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
