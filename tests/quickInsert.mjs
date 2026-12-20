import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'quickInsert-'))
const file = path.join(dir, '空白处插入.md')
const fence = '~~~\n\n~~~'
const table = '| 标题 | 标题 | 标题 |\n| --- | --- | --- |\n|  |  |  |'
const first = '上一段'
fs.writeFileSync(file, first)
const { page, quit, errors, delay, shot } = await launch([file], path.basename(dir) + '/profile')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(100)
}
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const item = (name) => page.locator('.menu button').filter({ hasText: name }).first()
const writer = page.locator('.writer')
const paper = page.locator('.paper')
const live = page.locator('.paper.live')
const saved = async (value) => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), value)
}
const tail = async () => {
  const b = await page.locator('.preview .scroll').boundingBox()
  await page.mouse.click(b.x + b.width / 2, b.y + b.height - 90, { button: 'right' })
}
const reset = async (value) => {
  await key('Control+/')
  await writer.fill(value)
  await delay(90)
  await key('Control+/')
  await page.waitForSelector('.paper.read')
  await saved(value)
}
const plus = async (name) => {
  await btn('插入内容').click()
  await page.locator('.blocks').getByRole('button', { name, exact: true }).click()
}
try {
  await page.waitForSelector('.paper.read p')
  await key('Control+e')
  for (const method of ['plus', 'shortcut', 'entered']) {
    await live.locator('p').first().click()
    await key('End')
    if (method === 'entered') await key('Enter')
    if (method === 'plus') await plus('代码块')
    else await key('Control+Shift+k')
    await saved(first + '\n' + fence)
    assert.equal(fs.readFileSync(file, 'utf8'), first + '\r\n~~~\r\n\r\n~~~')
    const result = await live.evaluate((el) => ({
      blank: el.querySelectorAll('section:first-child .mdLine').length,
      gap:
        el.querySelector('.codebox').getBoundingClientRect().top -
        el.querySelector('p').getBoundingClientRect().bottom,
      inside: !!getSelection().focusNode.parentElement.closest('pre'),
    }))
    assert.equal(result.blank, 0)
    assert.ok(result.gap >= 0 && result.gap < 25)
    assert.ok(result.inside)
    if (method === 'plus') await shot('quick-code')
    await page.keyboard.insertText('x')
    await saved(first + '\n~~~\nx\n~~~')
    await key('Control+z')
    await key('Control+z')
    await saved(first + (method === 'entered' ? '\n\n' : ''))
    if (method === 'entered') {
      await key('Control+y')
      await saved(first + '\n' + fence)
      await key('Control+z')
      await plus('代码块')
      await saved(first + '\n' + fence)
      await key('Control+z')
      await key('Control+z')
    }
    console.log('PASS', method, result)
  }
  await key('Control+e')
  await tail()
  await item('插入代码块').waitFor()
  await shot('quick-menu')
  await key('Escape')
  assert.equal(await page.locator('.menu').count(), 0)
  assert.equal(await page.locator('.paper.read').count(), 1)
  await saved(first)
  await tail()
  await item('插入代码块').click()
  await live.locator('.codebox').waitFor()
  await page.keyboard.insertText('let x = 1')
  await saved(first + '\n~~~\nlet x = 1\n~~~')
  await reset('上一段\n\n下一段')
  await paper.locator('[data-blank]').first().click({ button: 'right' })
  await item('插入表格').click()
  await live.locator('table').waitFor()
  await page.keyboard.insertText('功能')
  await saved(first + '\n\n' + table.replace('标题', '功能') + '\n\n下一段')
  await key('Control+z')
  await key('Control+z')
  await saved(first + '\n\n下一段')
  await live.locator('p').first().click()
  await plus('代码块')
  await saved(first + '\n' + fence + '\n\n下一段')
  await key('Control+z')
  await live.locator('[data-blank]').first().click({ button: 'right' })
  await item('插入代码块').click()
  await saved(first + '\n' + fence + '\n下一段')
  await key('Control+z')
  console.log('PASS click position, paragraph and explicit empty row, table focus, escape, undo')
  await reset('前\n\n\n\n后')
  await paper.locator('[data-blank]').nth(1).click({ button: 'right' })
  await item('插入代码块').click()
  await saved('前\n\n' + fence + '\n\n后')
  await key('Control+z')
  await saved('前\n\n\n\n后')
  await reset('')
  await tail()
  await item('插入表格').click()
  await live.locator('table').waitFor()
  await saved(table)
  await live.locator('td').first().click({ button: 'right' })
  await item('下方插入行').waitFor()
  assert.equal(await item('插入代码块').count(), 0)
  await key('Escape')
  await reset('文字')
  await tail()
  await item('插入 Mermaid 图表').click()
  await saved('文字\n~~~mermaid\nflowchart LR\n    A --> B\n~~~')
  await page.keyboard.insertText('graph TD\n    A --> C')
  await saved('文字\n~~~mermaid\ngraph TD\n    A --> C\n~~~')
  await key('Control+e')
  await page.locator('.paper.read .diagram svg').first().waitFor({ timeout: 5000 })
  console.log('PASS Mermaid starter replacement and rendering')
  for (const [name, body] of [
    ['公式块', '$$x^2$$'],
    ['待办清单', '- [ ] 待办事项'],
    ['分隔线', '---\n\n'],
  ]) {
    await reset(first + '\n\n后文')
    const row = paper.locator('p').first()
    const box = await row.boundingBox()
    await row.click({ button: 'right', position: { x: box.width - 12, y: box.height / 2 } })
    await item('插入' + name).click()
    await saved(first + '\n\n' + body + (name === '分隔线' ? '\n' : '\n\n') + '后文')
  }
  console.log('PASS paragraph margin, math, tasks, rule')
  const long = Array.from({ length: 80 }, (_, i) => '段落 ' + i).join('\n\n')
  await reset(long)
  await page.locator('.preview .scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await delay(160)
  await tail()
  await item('插入代码块').click()
  await live.locator('pre').waitFor()
  await delay(200)
  const visible = await live.evaluate((el) => {
    const bounds = el.parentElement.getBoundingClientRect()
    const rect = getSelection().getRangeAt(0).getBoundingClientRect()
    return [rect.top - bounds.top, bounds.bottom - rect.bottom]
  })
  console.log('long document caret', visible)
  assert.ok(visible.every((v) => v >= 0))
  await saved(long + '\n' + fence)
  await reset(table + '\n')
  await key('Control+e')
  await live.locator('.afterBlock').click({ timeout: 1800 })
  await plus('代码块')
  await saved(table + '\n' + fence)
  await reset('~~~js\nconst x=1')
  await tail()
  await item('插入表格').click()
  await page.getByText(/请先.*代码块/).waitFor({ timeout: 1500 })
  assert.equal(await page.locator('.paper.read').count(), 1)
  await saved('~~~js\nconst x=1')
  await reset('首段\n\n第二段\n\n第三段')
  const second = await paper.locator('p').nth(1).boundingBox()
  await page.mouse.click(second.x - 25, second.y + second.height / 2, { button: 'right' })
  await item('插入代码块').click()
  await saved('首段\n\n第二段\n' + fence + '\n\n第三段')
  await key('Control+z')
  const firstRow = await paper.locator('p').first().boundingBox()
  await page.mouse.click(firstRow.x + 15, firstRow.y - 12, { button: 'right' })
  await item('插入代码块').click()
  await saved(fence + '\n首段\n\n第二段\n\n第三段')
  console.log('PASS side and top padding, unclosed code and terminal table')
  await reset('文字')
  await key('Control+/')
  await key('Control+End')
  await key('Control+Shift+k')
  assert.equal(await writer.inputValue(), '文字\n' + fence)
  await key('Control+z')
  assert.equal(await writer.inputValue(), '文字')
  await writer.fill('甲\n\n乙')
  await key('Control+Home')
  const box = await writer.boundingBox()
  const height = await writer.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
  await page.mouse.click(box.x + 90, box.y + height * 1.5, { button: 'right' })
  await item('插入代码块').click()
  assert.equal(await writer.inputValue(), '甲\n' + fence + '\n乙')
  await key('Control+z')
  await key('Control+/')
  await btn('设置中心').click()
  await btn('源码对照模式').click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await paper.locator('[data-blank]').first().click({ button: 'right' })
  await item('插入代码块').click()
  await writer.waitFor()
  await page.keyboard.insertText('test')
  await saved('甲\n~~~\ntest\n~~~\n乙')
  console.log('PASS source and compare right click')
  assert.deepEqual(errors, [])
  console.log('PASS authored blank rows, empty document, table menu and source shortcut')
} catch (error) {
  console.log(
    await page.evaluate(() => [
      document.activeElement?.className,
      document.querySelector('.paper')?.innerText.slice(0, 180),
      document.querySelector('.menu')?.innerText,
    ]),
  )
  await shot('quick-failure')
  throw error
} finally {
  await quit()
}
