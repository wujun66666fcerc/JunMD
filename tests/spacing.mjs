import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'spacing-'))
const file = path.join(dir, '留白.md')
const before = '接下来：'
const list = '1. 点击左上角「新建对话」。\r\n2. 检查输入框是否为空。'
const original = before + '\r\n\r\n' + list + '\r\n'
fs.writeFileSync(file, original)
const profile = path.basename(dir) + '/data'
const measure = async (page) =>
  page.evaluate(() => {
    const p = document.querySelector('.paper p')
    const ol = document.querySelector('.paper ol')
    return {
      gap: ol.getBoundingClientRect().top - p.getBoundingClientRect().bottom,
      line: parseFloat(getComputedStyle(p).lineHeight),
      blanks: p.closest('section').querySelectorAll('.mdLine').length,
    }
  })
let savedLayout
const app = await launch([file], profile)
const { page, delay, quit } = app
const press = async (key) => {
  await page.keyboard.press(key)
  await delay(80)
}
try {
  await page.waitForSelector('.paper.read ol')
  const initial = await measure(page)
  const p = page.locator('.paper p').first()
  await p.dblclick()
  await page.waitForSelector('.paper.live')
  await press('End')
  for (let i = 0; i < 3; i++) await press('Enter')
  const live = await measure(page)
  await app.shot('spacing-edit')
  await p.dblclick()
  await page.waitForSelector('.paper.read')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  const read = await measure(page)
  await app.shot('spacing-read')
  const disk = fs.readFileSync(file, 'utf8')
  console.log('Spacing', JSON.stringify({ initial, live, read, disk }))
  assert.equal(disk, before + '\r\n'.repeat(5) + list + '\r\n')
  assert(Math.abs(live.gap - initial.gap - 3 * initial.line) < 1)
  savedLayout = read
  assert(Math.abs(live.gap - read.gap) < 1, 'read/edit gap mismatch')
  assert.deepEqual(read, live)
  console.log('PASS multiple Returns, read matches live, exact CRLF on double-click save')
  const middle = page.locator('.paper section').first().locator('.mdLine').nth(2)
  await middle.dblclick()
  await page.waitForSelector('.live')
  const focus = await page.evaluate(
    () => getSelection().focusNode.parentElement.closest('[data-run]')?.dataset.run,
  )
  assert.equal(Number(focus), before.length + 3)
  await page.keyboard.insertText('补充说明')
  await press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    before + '\r\n'.repeat(3) + '补充说明' + '\r\n'.repeat(2) + list + '\r\n',
  )
  await press('Control+z')
  await press('Control+e')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8'), disk)
  console.log('PASS re-enter at chosen blank, type, undo, preserve exact bytes')
  for (const key of ['Backspace', 'Delete']) {
    await middle.dblclick()
    await page.waitForSelector('.live')
    await press(key)
    const smaller = await measure(page)
    assert.equal(smaller.blanks, live.blanks - 1)
    assert(Math.abs(live.gap - smaller.gap - live.line) < 1)
    await press('Control+z')
    await press('Control+e')
    await page.waitForSelector('.paper.read')
    assert.deepEqual(await measure(page), read)
    assert.equal(fs.readFileSync(file, 'utf8'), disk)
  }
  console.log('PASS Backspace and Delete each remove one extra line, undo restores spacing')
  assert.deepEqual(app.errors, [])
} finally {
  await quit()
}

const reopened = await launch([file], profile)
try {
  const { page, delay } = reopened
  await page.waitForSelector('.paper.read ol')
  const expected = await measure(page)
  assert.deepEqual(expected, savedLayout)
  assert.equal(expected.blanks, 4)
  const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('设置中心')
  await click('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await page.locator('.paper section').first().locator('.mdLine').nth(2).dblclick()
  const writer = page.locator('.writer')
  await writer.waitFor()
  assert.equal(await writer.evaluate((n) => n.selectionStart), before.length + 3)
  assert.deepEqual(await measure(page), expected)
  await page.keyboard.press('Enter')
  await delay(120)
  const preview = await measure(page)
  assert(Math.abs(preview.gap - expected.gap - expected.line) < 1)
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.read')
  assert.deepEqual(await measure(page), preview)
  console.log('PASS reopen, compare preview caret and added line')
  await click('设置中心')
  await click('原位编辑')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  const fixture =
    [
      '',
      '',
      '段落甲',
      '段落乙',
      '## 小标题',
      '段落丙',
      '1. 一\n\n\n2. 二',
      '段落丁',
      '|列|值|\n|---|---|\n|示例|1|',
      '段落戊',
      '~~~js\n甲\n\n\n乙\n~~~',
      '段落己',
    ].join('\n\n\n') + '\n\n\n'
  const extra = path.join(dir, '不同区块.md')
  fs.writeFileSync(extra, fixture)
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    extra,
  )
  await page.locator('.paper.read table').waitFor()
  const gaps = () =>
    page.evaluate(() => {
      const rect = (n) => n.getBoundingClientRect()
      const items = [...document.querySelectorAll('.rendered>:is(p,ol,.codebox,.wide,h2)')]
      const lis = [...document.querySelectorAll('.rendered li')]
      return [
        rect(items[0]).top - rect(document.querySelector('.paper')).top,
        ...items.slice(1).map((el, i) => rect(el).top - rect(items[i]).bottom),
        rect(lis[1]).top - rect(lis[0].querySelector('p')).bottom,
        rect(items.at(-1).closest('section')).bottom - rect(items.at(-1)).bottom,
      ]
    })
  const first = await gaps()
  await page.locator('.paper p').first().dblclick()
  await page.locator('.live').waitFor()
  const second = await gaps()
  console.log('gaps by block', first.map(Math.round), second.map(Math.round))
  first.forEach((val, i) => assert(Math.abs(val - second[i]) < 1, 'gap ' + i))
  assert(first.every((g) => g > 30))
  await page.keyboard.press('Control+e')
  assert.equal(fs.readFileSync(extra, 'utf8'), fixture)
  const tail = path.join(dir, '行尾.md')
  fs.writeFileSync(tail, '\ufeff末尾')
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    tail,
  )
  await page.locator('.paper.read p').filter({ hasText: '末尾' }).dblclick()
  await page.keyboard.press('End')
  const caret = () =>
    page.evaluate(() => {
      const p = document.querySelector('.live p')
      return (
        (getSelection().getRangeAt(0).getBoundingClientRect().top - p.getBoundingClientRect().top) /
        parseFloat(getComputedStyle(p).lineHeight)
      )
    })
  const y = await caret()
  for (let i = 1; i <= 2; i++) {
    await page.keyboard.press('Enter')
    await delay(60)
    assert(Math.abs((await caret()) - y - i) < 0.05)
    assert.equal(await page.locator('.live .mdLine').count(), i)
  }
  await page.keyboard.press('Control+z')
  await page.keyboard.insertText('续写')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(tail, 'utf8'), '\ufeff末尾\r\n续写')
  console.log('PASS one physical row per Enter at EOF, undo, BOM and CRLF')
  assert.deepEqual(reopened.errors, [])
  console.log(
    'PASS spacing across leading, trailing, headings, list items, table, fenced code and paragraphs',
  )
} finally {
  await reopened.quit()
}
