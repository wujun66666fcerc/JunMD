import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'perf-'))
const file = path.join(dir, '长文档.md')
const code = process.argv.includes('--code')
const lists = process.argv.includes('--lists')
const mixed = process.argv.includes('--mixed')
const sample = lists
  ? '- 列表第一项\n  续行文字 abc\n- 列表第二项'
  : code
    ? '~~~js\nconst items=[1,2,3] // 示例\n~~~'
    : '这是一个**相同**的段落，使用说明文档。'
const text = ((mixed ? '# 每一章\r\n\n' : '# 每一章\n\n') + sample + '\n\n这里是更多内容。\n\n').repeat(900)
const word = 'abcdefghijklmnopq'
fs.writeFileSync(file, text)
const { page, quit, delay, errors } = await launch([file], path.basename(dir) + '/data')
try {
  await page.waitForSelector('h1')
  if (process.argv.includes('--pairs')) {
    await page.getByRole('button', { name: '设置中心', exact: true }).first().click()
    await page.getByLabel('自动补全括号').check()
    await page.getByLabel('自动补全 Markdown 符号').check()
    await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  }
  if (process.argv.includes('--after-search')) {
    await page.keyboard.press('Control+f')
    await page.locator('.find input').first().fill('每一章')
    await page.waitForFunction(() => CSS.highlights.get('find-matches')?.size === 900)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !CSS.highlights.has('find-matches'))
  }
  const index = lists ? 450 : 0
  const target = lists
    ? page.locator('.paper.read li').nth(index * 2)
    : page.locator(code ? 'pre code' : 'p').first()
  await target.dblclick(lists ? { position: { x: 36, y: 48 } } : undefined)
  await page.waitForSelector('.live')
  await delay(600)
  await page.keyboard.press('End')
  const latency = await page.evaluate(async (word) => {
    const root = document.querySelector('.live')
    // A closed, nonempty search must not renormalize a clean document.
    let passes = 0
    let scans = 0
    const query = root.querySelectorAll
    root.querySelectorAll = function (selector) {
      if (selector.startsWith('.diagram')) scans++
      return query.call(this, selector)
    }
    const normalize = root.normalize
    root.normalize = function () {
      passes++
      return normalize.call(this)
    }
    const samples = []
    for (const value of word) {
      const start = performance.now()
      root.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'insertText',
          data: value,
          bubbles: true,
          cancelable: true,
        }),
      )
      await new Promise((ok) => setTimeout(ok, 0))
      getSelection().getRangeAt(0).getBoundingClientRect()
      samples.push(Math.round(performance.now() - start))
    }
    delete root.normalize
    delete root.querySelectorAll
    if (passes) throw Error('Unexpected full document normalization passes: ' + passes)
    if (scans) throw Error('Unexpected diagram scans in a document without diagrams: ' + scans)
    return samples
  }, word)
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  const last = lists ? '续行文字 abc' : code ? '示例' : '使用说明文档。'
  const at = text.indexOf(last, (text.length / 900) * index) + last.length
  assert.equal(fs.readFileSync(file, 'utf8'), text.slice(0, at) + word + text.slice(at))
  assert.deepEqual(errors, [])
  console.log(
    'PASS 2700 blocks, 17 edits, exact disk comparison. Input event to caret layout (ms)',
    lists ? 'list continuation' : code ? 'code' : 'paragraph',
    latency.join(','),
    'median',
    [...latency].sort((a, b) => a - b)[8],
  )
} finally {
  await quit()
}
