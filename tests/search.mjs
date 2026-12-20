import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'search-'))
const file = path.join(dir, '查找与替换.md')
const original =
  '# 单元格与标点\n\n|名称|状态|\n|---|---|\n|苹果|完成|\n\nİabc .*[汉] İABC\n\n' +
  '## 标题\n\n文段A\n\n文段B\n\n'.repeat(900)
fs.writeFileSync(file, original)
const { page, quit, errors, delay } = await launch([file], path.basename(dir) + '/data')
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const key = async (name) => {
  await page.keyboard.press(name)
  await delay(70)
}
try {
  await page.waitForSelector('.paper.read table')
  await key('Control+f')
  const query = page.locator('.find input').first()
  const times = await query.evaluate(async (el) => {
    const results = []
    for (const value of ['文', '文段', '文段A', '文段', '']) {
      const start = performance.now()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new InputEvent('input', { bubbles: true }))
      await new Promise((done) => setTimeout(done, 0))
      const hits = document.querySelectorAll('mark.match')
      results.push([hits.length, Math.round(performance.now() - start)])
    }
    return results
  })
  assert.deepEqual(
    times.map(([count]) => count),
    [1800, 1800, 900, 1800, 0],
  )
  await query.fill('文段A')
  await page.waitForFunction(() => document.querySelectorAll('mark.match').length === 900)
  await key('Escape')
  await page.locator('mark.match').first().waitFor({ state: 'detached' })
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  console.log('PASS long-document search count and no writes, [matches, ms]', times)
  await btn('源码').click()
  const writer = page.locator('.writer')
  await writer.waitFor()
  const selection = async () => writer.evaluate((el) => [el.selectionStart, el.selectionEnd])
  const before = await selection()
  await key('Control+h')
  await query.fill('abc')
  await delay(260)
  assert.equal(await page.locator('.find small').innerText(), '1/2')
  await key('Shift+Enter')
  assert.equal(await page.locator('.find small').innerText(), '2/2')
  assert.deepEqual(await selection(), before)
  const replacement = page.locator('.find input').last()
  await replacement.fill('新值')
  await btn('替换').click()
  await delay(120)
  assert.equal(await writer.inputValue(), original.replace('ABC', '新值'))
  await key('Control+z')
  assert.equal(await writer.inputValue(), original)
  await query.fill('.*[汉]')
  await replacement.fill('$&原样')
  await btn('全部替换').click()
  await delay(120)
  assert.equal(
    await writer.inputValue(),
    original.replace('.*[汉]', () => '$&原样'),
  )
  await key('Control+z')
  assert.equal(await writer.inputValue(), original)
  await key('Control+s')
  await key('Escape')
  await btn('源码').click()
  await page.locator('.paper.read').waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  console.log('PASS reverse navigation, exact Unicode replacement, punctuation and literal $&, undo and save')
  await page.setViewportSize({ width: 720, height: 420 })
  await btn('左右分栏').click()
  await btn('左右分栏').click()
  const cell = page.locator('.pane.active td').first()
  await cell.dblclick()
  const tools = page.locator('.tableTools')
  await tools.waitFor()
  await delay(250)
  const buttons = await tools.locator('button').evaluateAll((nodes) =>
    nodes.map((el) => {
      const b = el.getBoundingClientRect()
      return [el.title, el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))]
    }),
  )
  assert(buttons.length === 7 && buttons.every(([, ok]) => ok), JSON.stringify(buttons))
  await btn('下方插入行').click()
  await delay(120)
  assert.equal(await page.locator('.pane.active tbody tr').count(), 2)
  await key('Control+z')
  await key('Control+e')
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  assert.deepEqual(errors, [])
  console.log('PASS all seven table tools reachable in third pane, insert row, undo')
} finally {
  await quit()
}
