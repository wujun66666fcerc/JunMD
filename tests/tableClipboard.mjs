import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'table-clipboard-'))
const file = path.join(dir, '表格.md')
const png = new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng()
fs.writeFileSync(path.join(dir, 'photo.png'), png)
const image = '![图](photo.png)'
const first = '| 名称 | 内容 |\n| --- | --- |\n| 单元格 | ' + image + ' |'
const last = '左 | 右\n--- | ---\n甲 | 乙'
const original = first + '\n\n下一段\n\n' + last
const crlf = (text) => text.replaceAll('\n', '\r\n')
fs.writeFileSync(file, crlf(original))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const live = page.locator('.live')
const photo = live.locator('td .photo img')
const gap = live.locator('section').first().locator('.gap')
const tail = live.locator('.afterBlock')
const key = (key) => page.keyboard.press(key)
const paste = (text) => page.evaluate((text) => window.pasteSample(text), text)
async function check(expected) {
  assert.deepEqual(errors, [])
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), crlf(expected))
  assert.equal(await live.locator('tr').count(), 4)
}
async function undo() {
  await key('Control+z')
  await check(original)
}
async function delayedBitmap() {
  await page.evaluate(() => delete window.resume)
  await paste()
  await page.waitForFunction(() => !!window.resume)
  await live.locator('td').last().click()
  await key('End')
  await page.evaluate(() => window.resume())
  await live.locator('p .photo img').waitFor()
}
try {
  await page.waitForSelector('.paper.read')
  await page.evaluate(
    (png) => {
      // Use the editor's actual paste and copy handlers without touching the system clipboard.
      window.pasteSample = (text) => {
        const dt = new DataTransfer()
        if (text) dt.setData('text/plain', text)
        else dt.items.add(new File([new Uint8Array(png)], 'photo.png', { type: 'image/png' }))
        document.activeElement.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        )
      }
      const send = chrome.webview.postMessage.bind(chrome.webview)
      chrome.webview.postMessage = (m) => {
        if (m.op === 'image') {
          window.resume = () => send(m)
          return
        }
        if (m.op === 'paste') window.pasteSample('右键粘贴')
        else if (m.op === 'copy') window.copied = m.markup
        else return send(m)
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
      }
    },
    [...png],
  )
  await paste('阅读粘贴')
  await live.waitFor()
  await check(original + '\n\n阅读粘贴')
  await undo()
  // A cut may mount table tools in the same commit that detaches their old cell.
  for (const command of ['Control+x', 'Delete', 'Backspace', 'Control+x', 'Control+x']) {
    await live.locator('td').first().click()
    await page.locator('.tableTools').waitFor()
    await photo.click()
    await live.locator('.photo.selected').waitFor()
    await key(command)
    await photo.waitFor({ state: 'detached' })
    await check(original.replace(image, ''))
    if (command === 'Control+x') assert.equal(await page.evaluate(() => window.copied), image)
    await undo()
  }
  console.log('PASS repeated cut, delete and undo keep the editor and table alive')

  for (const keyName of ['Backspace', 'Delete']) {
    await gap.click()
    await key(keyName)
    await check(original)
  }
  await live.locator('p').first().click()
  await key('Home')
  await key('Backspace')
  await check(original)
  await gap.click()
  await key('Enter')
  await check(original.replace('下一段', '\n下一段'))
  await key('Backspace')
  await check(original)
  await live
    .locator('table')
    .last()
    .evaluate((table) => {
      const [left, right] = table.querySelectorAll('td [data-run]:first-child')
      getSelection().setBaseAndExtent(right.firstChild, 1, left.firstChild, 0)
    })
  await paste('禁止跨格替换')
  await check(original)
  await key('Backspace')
  await check(original)
  console.log('PASS protected delimiter, removable extra row and cross-cell selection')

  await gap.click()
  await paste('表外文字')
  await check(original.replace('下一段', '表外文字\n下一段'))
  await undo()
  await gap.click()
  await page.keyboard.insertText('输入')
  await check(original.replace('下一段', '输入\n下一段'))
  await undo()

  await gap.click()
  await delayedBitmap()
  await check(original.replace('下一段', '![截图](<photo.png>)\n下一段'))
  assert.equal(await photo.count(), 1)
  await key('x')
  await check(original.replace('下一段', '![截图](<photo.png>)\n下一段') + 'x')
  await key('Control+z')
  await undo()
  console.log('PASS typing, pasted text and delayed bitmap preserve the table separator and moved caret')

  // The last cell has no trailing pipe. Its end and the virtual blank share an offset.
  await tail.click()
  await paste('表外')
  await check(original + '\n\n表外')
  await undo()
  await paste('\n再贴')
  await check(original + '\n\n再贴')
  await undo()
  await delayedBitmap()
  await check(original + '\n\n![截图](<photo.png>)')
  await key('x')
  await check(original + 'x\n\n![截图](<photo.png>)')
  await key('Control+z')
  await undo()
  await tail.click({ button: 'right' })
  await page.locator('.menu button').filter({ hasText: /^粘贴/ }).click()
  await live.getByText('右键粘贴', { exact: true }).waitFor()
  await check(original + '\n\n右键粘贴')
  await undo()
  await live.locator('td').last().click()
  await key('End')
  await paste('格内')
  await check(original + '格内')
  await undo()
  await key('ArrowDown')
  await paste(image)
  await live.locator('p .photo img').waitFor()
  await check(original + '\n\n' + image)
  await shot('table-clipboard')
  await undo()
  assert.deepEqual(errors, [])
  console.log('PASS virtual row, undo, context paste, direct last-cell paste and ArrowDown')
} finally {
  await quit()
}
