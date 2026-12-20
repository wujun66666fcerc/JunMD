import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.join(root, 'scope-'))
const file = path.join(dir, '选区.md')
const code = 'const distance=1\nlet step=2'
const source = [
  '# 开始',
  '~~~js\n' + code + '\n~~~',
  '$$\nx^2+1\n$$',
  '行内 $y=0$ 公式及 `foo` 示例。',
  '| 甲 | 乙 |\n|---|---|\n| mycell | **text2** |\n|  | 尾 |',
  '~~~\n\n~~~',
  '结束',
].join('\n\n')
fs.writeFileSync(file, source)
const { page, delay, quit, errors } = await launch([file], path.basename(dir) + '/data')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(55)
}
const selected = () => page.evaluate(() => getSelection().toString())
async function save(expected) {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), expected)
}
try {
  await page.setViewportSize({ width: 1450, height: 980 })
  await page.locator('.paper.read').waitFor()
  for (const [selector, text] of [
    ['pre code', code],
    ['.formula .katex', 'x^2+1'],
    ['.inlineFormula .katex', 'y=0'],
    ['td', 'mycell'],
    ['td strong', '**text2**'],
    ['th', '甲'],
    ['p code', 'foo'],
    ['td >> nth=2', ''],
    ['.codebox >> nth=1 >> pre', ''],
  ]) {
    await page.locator(selector).first().dblclick()
    await page.locator('.paper.live').waitFor()
    await delay(130)
    for (let i = 0; i < 2; i++) {
      await key('Control+a')
      const actual = await selected()
      assert.ok(!actual.includes('开始'), selector + ' selected globally')
      if (!text.startsWith('**')) assert.equal(actual, text, selector)
    }
    await page.keyboard.insertText('abc')
    await delay(100)
    await save(
      text
        ? source.replace(text, 'abc')
        : selector.includes('td')
          ? source.replace('|  | 尾', '| abc | 尾')
          : source.replace('~~~\n\n~~~', '~~~\nabc\n~~~'),
    )
    await key('Control+z')
    await save(source)
    await key('Control+e')
    await page.locator('.paper.read').waitFor()
    console.log('PASS select, replace, save, undo', selector)
  }
  await page.locator('h1').dblclick()
  const marker = page.locator('.codeBar [data-run]').last()
  await marker.click()
  await delay(80)
  assert.equal(await page.locator('.languagePicker').count(), 0)
  assert.equal(await marker.evaluate((m) => m.contains(getSelection().anchorNode)), true)
  await page.locator('.languageToggle').last().click()
  await page.locator('.languagePicker input').fill('java')
  await key('Control+a')
  assert.equal(
    await page.locator('.languagePicker input').evaluate((n) => n.selectionEnd - n.selectionStart),
    4,
  )
  await key('Escape')
  await page.locator('pre').first().click()
  await key('Control+Shift+a')
  assert.ok((await selected()).includes('开始') && (await selected()).includes('结束'))
  await page.locator('.top [aria-label="设置中心"]').click()
  await page.getByRole('button', { name: '源码对照模式' }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  const writer = page.locator('.writer')
  for (const target of [code, 'mycell', 'x^2+1']) {
    await writer.evaluate((n, text) => {
      n.focus()
      const pos = n.value.indexOf(text) + 1
      n.setSelectionRange(pos, pos)
    }, target)
    await key('Control+a')
    assert.equal(await writer.evaluate((n) => n.value.slice(n.selectionStart, n.selectionEnd)), target)
  }
  assert.deepEqual(errors, [])
  console.log('PASS syntax click, combobox, explicit full selection and comparison selection')
} finally {
  await quit()
}
