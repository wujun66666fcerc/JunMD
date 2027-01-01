import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'diagrams-'))
const file = path.join(dir, '图表与空代码.md')
const chart =
  'flowchart LR\n    D["dummy"] --> A["1<br/>cur"] --> C["3"] --> E["4"]\n    style A fill:#eee,stroke:#2563eb,color:#000'
const empty = '~~~\n\n~~~'
const text = '前文\n\n' + empty + '\n\n~~~text\n' + chart + '\n~~~\n\n后文'
fs.writeFileSync(file, text)
const { page, delay, shot, errors, quit } = await launch([file], path.basename(dir) + '/data')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(130)
}
const paste = (value) =>
  page.evaluate((value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, value)
const saved = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  return fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
}
const code = page.locator('.live .codebox')
const pick = page.getByRole('combobox', { name: '代码语言' })
const preview = page.locator('.diagram svg:visible')
const edit = page.getByRole('button', { name: '编辑图表源码' })
const show = page.getByRole('button', { name: '预览图表' })
try {
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  await code.first().locator('pre').click()
  await key('Enter')
  assert.equal(await saved(), text.replace(empty, '~~~\n\n\n~~~'))
  await key('Control+z')
  await code.first().locator('pre').click()
  await key('Backspace')
  assert.equal(await saved(), text.replace(empty, ''))
  await page.keyboard.insertText('接着写')
  assert.equal(await saved(), text.replace(empty, '接着写'))
  await key('Control+z')
  await key('Control+z')
  assert.equal(await saved(), text)
  await code.first().locator('pre').click()
  await key('Shift+Enter')
  assert.equal(await saved(), text.replace(empty, '~~~\n\n\n~~~'))
  await key('Control+z')
  console.log('PASS empty Backspace, caret, undo, Enter and soft break')
  await code.last().locator('.languageToggle').click()
  await page.locator('.languagePicker').waitFor()
  const icons = page.locator('.languagePicker img.languageIcon')
  assert.equal(await icons.count(), 40)
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.languagePicker img')].every(
      (i) => i.naturalWidth > 0 && i.src.startsWith('data:image/svg+xml;'),
    ),
  )
  await page.locator('.languagePicker').screenshot({ path: path.join(root, 'language-icons.png') })
  await pick.fill('new-code')
  assert.equal(await page.locator('svg.languageIcon').count(), 1)
  for (const q of ['mermaid', '图表', '流程图']) {
    await pick.fill(q)
    assert.match(await page.getByRole('option').first().innerText(), /Mermaid/)
  }
  await shot('mermaid-picker')
  await pick.press('Enter')
  await preview.first().waitFor({ timeout: 9000 })
  assert.equal(await saved(), text.replace('~~~text', '~~~mermaid'))
  await shot('mermaid-preview')
  async function inspectChart() {
    const started = performance.now()
    await preview.first().click()
    const img = page.locator('.lightbox img')
    await img.waitFor({ timeout: 1800 })
    await page.waitForFunction(() => document.querySelector('.lightbox img')?.naturalWidth > 0)
    console.log('PASS rendered chart opens (ms)', Math.round(performance.now() - started))
    const rect = await img.boundingBox()
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -95)
    await delay(150)
    const zoomed = await img.boundingBox()
    assert(zoomed.width > rect.width)
    await page.mouse.down()
    await page.mouse.move(x + 45, y + 30, { steps: 5 })
    await page.mouse.up()
    await delay(100)
    assert(Math.abs((await img.boundingBox()).x - zoomed.x - 45) < 2)
    await shot('mermaid-viewer')
    await key('Escape')
    await preview.first().waitFor({ timeout: 1200 })
    assert.equal(await img.count(), 0)
  }
  await inspectChart()
  assert.equal(await saved(), text.replace('~~~text', '~~~mermaid'))
  await edit.click()
  await page.locator('.expression.expose .notation').waitFor()
  assert.equal(await page.evaluate(() => getSelection().focusOffset), '~~~mermaid\n'.length)
  await shot('mermaid-source')
  await show.click()
  await preview.first().waitFor()
  await inspectChart()
  await key('Control+z')
  assert.equal(await saved(), text)
  console.log('PASS language picker, immediate preview, local source and undo')
  await code.first().locator('pre').click()
  await paste(chart)
  await preview.first().waitFor({ timeout: 6000 })
  assert.equal(await saved(), text.replace(empty, '~~~mermaid\n' + chart + '\n~~~'))
  await key('Control+z')
  assert.equal(await saved(), text)
  assert.deepEqual(errors, [])
  console.log('PASS paste detection with one undo')
  await code.first().locator('.languageToggle').click()
  await pick.fill('Mermaid')
  await pick.press('Enter')
  await page.locator('.expression.expose .notation').waitFor()
  await paste('sequenceDiagram\n甲->>乙: 早上好')
  await preview.first().waitFor({ timeout: 6000 })
  assert.equal(await saved(), text.replace(empty, '~~~mermaid\nsequenceDiagram\n甲->>乙: 早上好\n~~~'))
  await key('Control+z')
  await key('Control+z')
  assert.equal(await saved(), text)
  const writer = page.locator('.writer')
  const replaceSource = async (src) => {
    await writer.fill(src)
    await delay(150)
    assert.equal(await writer.inputValue(), src)
  }
  await key('Control+/')
  await writer.waitFor()
  await replaceSource('~~~\n~~~')
  await key('Control+/')
  await key('Control+e')
  await code.locator('pre.emptyFence').click()
  await key('Backspace')
  assert.equal(await saved(), '')
  await key('Control+Shift+k')
  await code.locator('pre').waitFor()
  assert.equal(await saved(), empty)
  const consumed = await page.evaluate(
    () =>
      !document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Backspace',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
  )
  assert.equal(consumed, false)
  assert.equal(await saved(), empty)
  await key('Backspace')
  assert.equal(await saved(), '')
  await paste(chart)
  await preview.waitFor({ timeout: 6000 })
  assert.equal(await saved(), '~~~mermaid\n' + chart + '\n~~~')
  await key('Control+z')
  assert.equal(await saved(), '')
  console.log('PASS choosing empty Mermaid, adjacent fences, blank paragraph paste')
  await key('Control+/')
  const invalid = '~~~mermaid\nflowchart LR\nA --> B\nB --> ]\n~~~'
  await replaceSource(invalid)
  await key('Control+/')
  await page.waitForSelector('.paper.read')
  const error = page.locator('.diagramError')
  await error.waitFor()
  assert.match(await error.innerText(), /第 3 行.*字符/)
  assert.equal(await page.locator('.diagramFault').innerText(), 'B --> ]')
  await shot('mermaid-error')
  await edit.click()
  await show.waitFor()
  assert.equal(await page.evaluate(() => getSelection().focusOffset), invalid.indexOf('B --> ]'))
  await key('End')
  await key('Backspace')
  await page.keyboard.insertText('C')
  await show.click()
  await preview.waitFor()
  assert.equal(await saved(), invalid.replace(']', 'C'))
  console.log('PASS syntax line, locating source from read mode, editing and returning to preview')
  await key('Control+e')
  await inspectChart()
  const button = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await button('设置中心')
  await button('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await edit.click()
  await writer.waitFor()
  await inspectChart()
  assert.equal(await writer.evaluate((el) => el.selectionStart), invalid.indexOf('flowchart'))
  await replaceSource(text)
  await writer.evaluate((el) => el.setSelectionRange(8, 8))
  await key('Backspace')
  assert.equal(await writer.inputValue(), text.replace(empty, ''))
  await key('Control+z')
  assert.equal(await writer.inputValue(), text)
  await writer.evaluate((el) => el.setSelectionRange(8, 8))
  await key('Enter')
  assert.equal(await writer.inputValue(), text.replace(empty, '~~~\n\n\n~~~'))
  await key('Control+z')
  await writer.evaluate((el) => el.setSelectionRange(8, 8))
  await paste(chart)
  await preview.waitFor()
  assert.equal(await saved(), text.replace(empty, '~~~mermaid\n' + chart + '\n~~~'))
  await key('Control+/')
  await replaceSource(empty)
  await writer.evaluate((el) => el.setSelectionRange(4, 4))
  await key('Backspace')
  assert.equal(await writer.inputValue(), '')
  await key('Control+z')
  assert.equal(await writer.inputValue(), empty)
  await key('Control+/')
  await page.locator('.paper .languageToggle').first().click()
  await pick.waitFor()
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.locator('.languagePicker').screenshot({ path: path.join(root, 'language-icons-dark.png') })
  assert.deepEqual(errors, [])
  console.log('PASS compare and raw source, selection, saving, dark icons')
} catch (error) {
  console.log(
    await page.evaluate(() => [
      document.activeElement?.className,
      document.querySelector('.paper')?.innerText.slice(0, 240),
      getSelection()?.focusOffset,
    ]),
  )
  await shot('diagram-failure')
  throw error
} finally {
  await quit()
}
