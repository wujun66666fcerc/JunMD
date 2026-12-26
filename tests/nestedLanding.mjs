import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'nested-landing-'))
const file = path.join(dir, '引用和列表.md')
const rows = (n, render) => Array.from({ length: n }, (_, i) => render(i)).join('\n')
const paragraph = '白云慢慢移过山脊。'.repeat(45)
const wrapped = '`甲\\|乙` ' + '起伏的山脊，过去常有云雾缭绕。'.repeat(8) + '**命中表格**'
const text = [
  paragraph,
  '> 1. 代码\n>    ~~~js',
  rows(24, (i) => '>    ' + (i === 17 ? '// 命中代码' : i === 8 ? '' : 'let x' + i + ' = 2')),
  '>    ~~~',
  '>\n> |首列|引用表头|\n> |---|---|',
  rows(25, (i) => '> |编号' + i + '|' + (i === 16 ? wrapped : '晴') + '|'),
  '>\n> > 一|二\n> > ---|---\n> > [[清单\\|标签]] 内层甲列|末列',
  '>\n> 表后文字。',
  '',
  '- 项目\n\n  |条目|天气|\n  |---|---|',
  rows(21, (i) => '  |第' + i + '天|' + (i === 13 ? '列表表格' : '阴') + '|'),
  '',
  '  ~~~txt\n  开始\n  \n  另行代码\n  ~~~',
  '',
  paragraph,
].join('\n')
const original = '\ufeff' + text.replaceAll('\n', '\r\n')
fs.writeFileSync(file, original)
const { page, quit, errors } = await launch([file], path.basename(dir) + '/data')
try {
  await page.setViewportSize({ width: 820, height: 710 })
  await page.locator('.paper.read').waitFor()
  await page.evaluate(() => {
    window.glyph = (name, index) => {
      const walker = document.createTreeWalker(document.querySelector('.paper'), NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        const i = node.data.indexOf(name)
        if (i < 0) continue
        const r = new Range()
        r.setStart(node, i + index)
        r.setEnd(node, i + index + 1)
        const box = r.getBoundingClientRect()
        return { x: box.left + 2, y: box.top + box.height / 2, node, at: i + index }
      }
      throw Error('Missing glyph ' + name)
    }
  })
  for (const [name, index] of [
    ['命中代码', 1],
    ['引用表头', 2],
    ['命中表格', 1],
    ['内层甲列', 2],
    ['表后文字', 1],
    ['列表表格', 1],
    ['另行代码', 0],
  ]) {
    for (const mode of ['live', 'read']) {
      const point = await page.evaluate(
        async ({ name, index, mode }) => {
          const sc = document.querySelector('.paper').closest('.scroll')
          sc.scrollTop += glyph(name, index).y - sc.getBoundingClientRect().top - sc.clientHeight / 2
          await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
          const { x, y, node, at } = glyph(name, index)
          const hit = document.caretRangeFromPoint(x, y)
          if (hit.startContainer !== node || hit.startOffset !== at) throw Error('Wrong fixture hit ' + name)
          window.nestedFrames = []
          const frame = () => {
            if (document.querySelector('.paper.' + mode)) window.nestedFrames.push(glyph(name, index).y - y)
            if (window.nestedFrames.length < 6) requestAnimationFrame(frame)
          }
          requestAnimationFrame(frame)
          return { x, y }
        },
        { name, index, mode },
      )
      await page.mouse.dblclick(point.x, point.y)
      await page.waitForFunction(() => window.nestedFrames.length === 6, null, { timeout: 3000 })
      const { delta, offset } = await page.evaluate(() => {
        const s = getSelection()
        const run = s.focusNode?.parentElement?.closest('[data-run]')
        let offset
        if (run && s.isCollapsed) {
          const r = new Range()
          r.selectNodeContents(run)
          r.setEnd(s.focusNode, s.focusOffset)
          offset = Number(run.closest('section').dataset.from) + Number(run.dataset.run) + r.toString().length
        }
        return { delta: window.nestedFrames, offset }
      })
      assert.ok(
        delta.every((d) => Math.abs(d) < 1.1),
        JSON.stringify({ name, mode, delta }),
      )
      if (mode === 'live') assert.equal(offset, text.indexOf(name) + index, name)
    }
  }
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  console.log('PASS nested code and table double-clicks keep source offsets and glyphs in both directions')
} finally {
  await quit()
}
