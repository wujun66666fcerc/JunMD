import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'literal-'))
const file = path.join(dir, '摘录.md')
const original = '开头两字末尾\r\n\r\n下段\n换行\r\n'
const init = original.replaceAll('\r', '')
const bom = '\ufeff'
fs.writeFileSync(file, bom + original)
fs.copyFileSync('tests/sample.svg', path.join(dir, '花.svg'))
const { page, quit, errors, shot } = await launch([file], path.relative(root, path.join(dir, 'prefs')))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const btn = (name) => page.getByRole('button', { name, exact: true })
const selection = () => writer.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection])
async function save() {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  return fs.readFileSync(file, 'utf8')
}
const issues = []
try {
  await page.locator('.paper.read').waitFor()
  for (const mode of ['raw', 'compare']) {
    if (mode === 'raw') await key('Control+/')
    else {
      await key('Control+/')
      await btn('设置中心').click()
      await btn('源码对照模式').click()
      await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
      await key('Control+e')
    }
    await writer.waitFor()
    for (const [name, plain, html] of [
      ['language', 'if (![1, 2].includes(x)) return'],
      ['formula', '$$x+y$$'],
      ['image', '行内![图片](花.svg)说明'],
      ['table', '|甲|乙|\r\n|---|---|\r\n|1|2|'],
      ['diagram', '~~~mermaid\ngraph TD\nA-->B\n~~~'],
      ['prose', '标题与正文', '<h2>标题</h2><strong>与正文</strong>'],
      ['mixed', '起点\n\n![示例](花.svg)\n终点'],
      ['text', '🧑🏽‍🔧篆刻'],
    ]) {
      const from = 2,
        to = 4
      await writer.evaluate(
        (el, { from, to, plain, html }) => {
          el.focus()
          el.setSelectionRange(from, to, 'backward')
          const data = new DataTransfer()
          data.setData('text/plain', plain)
          if (html) data.setData('text/html', html)
          el.dispatchEvent(
            new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
          )
        },
        { from, to, plain, html },
      )
      await page.waitForFunction((v) => document.querySelector('.writer').value !== v, init)
      const saved = await save()
      const actual = await writer.inputValue()
      const literal = plain.replace(/\r\n?/g, '\n')
      const expected = init.slice(0, from) + literal + init.slice(to)
      const pos = await selection()
      if (process.argv.includes('--shots') && name === 'language') await shot('source-paste-' + mode)
      const bytes = bom + original.slice(0, from) + literal.replaceAll('\n', '\r\n') + original.slice(to)
      if (actual !== expected || bytes !== saved || pos[0] !== from + literal.length || pos[1] !== pos[0]) {
        console.log('altered', JSON.stringify({ mode, name, actual, saved, pos }))
        issues.push([mode, name])
      }
      await key('Control+z')
      assert.equal(await writer.inputValue(), init)
      const undo = await selection()
      if (undo.join() !== '2,4,backward') {
        issues.push([mode, name, 'undo'])
        console.log('undo', mode, name, undo)
      }
      assert.equal(await save(), bom + original)
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(issues, [])
  console.log('PASS literal source paste in both views, original bytes and reverse selection on undo')
} finally {
  await quit()
}
