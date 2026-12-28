import { launch, root } from './driver.mjs'
import { copyProbe } from './copyProbe.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'code-selection-'))
const file = path.join(dir, '代码选区.md')
// Preserve the author's zero-width space, not the anchors used for blank lines.
const body = '    if (亮) {\n\treturn "空\u200b格"\n\n\n\n    }   \n'
const block = '~~~js\n' + body + '\n~~~'
const text = [
  '开头文字',
  block,
  '下段文字',
  '~~~javascript\njavascript\nbb\njavascript\n~~~',
  '    缩进首行\n      缩进中行\n    缩进末行',
  '> 引文\n>\n> ~~~text\n> 重复\n> 末行\n> ~~~\n>\n> 中间\n>\n> ~~~text\n> 重复\n> 末行\n> ~~~',
  '- ~~~text\n  列表首行\n  \n  列表末行\n  ~~~',
  '表后正文',
  '  ~~~text\n\t制表行\n  后一行\n  ~~~',
  '~~~\n未闭合\n  开放结尾\n',
].join('\n\n')
const bytes = (source) => Buffer.from('\ufeff' + source.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(text))
const { page, quit, errors } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const read = page.locator('.paper.read')
const live = page.locator('.paper.live')
const saved = () => page.locator('.filename[data-save-state=saved]').waitFor()

async function selectCode(root, index, a, b) {
  await root
    .locator('.codebox pre, .codebox > .mdLiteral')
    .nth(index)
    .evaluate(
      (pre, [a, b]) => {
        const point = (offset) => {
          const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
          while (w.nextNode()) {
            const node = w.currentNode
            if (node.parentElement.closest('[data-ui]')) continue
            if (offset <= node.length) return [node, offset]
            offset -= node.length
          }
          throw Error('Selection outside code')
        }
        getSelection().setBaseAndExtent(...point(a), ...point(b))
      },
      [a, b],
    )
}
async function checkCopy(sheet, copy) {
  const line = body.indexOf('\n\n')
  for (const [from, to] of [
    [body.length, 0],
    [1, body.length - 1],
    [0, 2],
    [line, line + 3],
  ]) {
    await selectCode(sheet, 0, from, to)
    const packet = await copy(sheet)
    assert.equal(packet.text, body.slice(Math.min(from, to), Math.max(from, to)))
    assert(!packet.html.includes('data-run'))
    assert.equal((await copy(sheet, true)).text, packet.text)
  }
  await selectCode(sheet, 4, 0, '重复\n末行'.length)
  assert.equal((await copy(sheet)).text, '重复\n末行')
  assert.equal((await copy(sheet, true)).text, '重复\n> 末行')
  await sheet.evaluate((p) => {
    const first = p.querySelector('p')
    const last = Array.from(p.querySelectorAll('p')).find((n) => n.textContent === '下段文字')
    const start = (el) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().setBaseAndExtent(start(first), 0, start(last), 4)
  })
  const mixed = (await copy(sheet)).text
  assert(
    mixed.startsWith('开头文字') && mixed.includes(body) && mixed.endsWith('下段文字'),
    JSON.stringify(mixed),
  )
  await sheet.evaluate(() => getSelection().removeAllRanges())
}

async function position(index, row, column) {
  return read
    .locator('.codebox pre')
    .nth(index)
    .evaluate(
      async (pre, [row, column]) => {
        pre.scrollIntoView({ block: 'center' })
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const lines = pre.textContent.split('\n')
        const at = lines.slice(0, row).reduce((n, s) => n + s.length + 1, 0) + column
        const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
        let left = at
        while (walker.nextNode()) {
          const node = walker.currentNode
          if (left >= node.length) {
            left -= node.length
            continue
          }
          const r = new Range()
          r.setStart(node, left)
          r.setEnd(node, left + 1)
          const rect = r.getBoundingClientRect()
          const x = rect.left + Math.min(1, rect.width / 6),
            y = rect.top + rect.height / 2
          const hit = document.caretRangeFromPoint(x, y)
          r.selectNodeContents(pre)
          r.setEnd(hit.startContainer, hit.startOffset)
          if (!pre.contains(hit.startContainer) || r.toString().length !== at) throw Error('Invalid code hit')
          return { x, y }
        }
        throw Error('Missing code row')
      },
      [row, column],
    )
}

const cases = [
  [0, 0, 4, text.indexOf('if (亮)')],
  [1, 0, 0, text.indexOf('\njavascript\n') + 1],
  [1, 1, 0, text.indexOf('bb')],
  [2, 1, 2, text.indexOf('缩进中行')],
  [2, 2, 0, text.indexOf('缩进末行')],
  [3, 0, 0, text.indexOf('重复')],
  [4, 0, 0, text.lastIndexOf('重复')],
  [5, 2, 0, text.indexOf('列表末行')],
  [6, 0, 2, text.indexOf('制表行')],
  [6, 1, 0, text.indexOf('后一行')],
  [7, 1, 2, text.indexOf('开放结尾')],
]
try {
  await read.waitFor()
  const { selection } = await copyProbe(page)
  await checkCopy(read, selection)
  await key('Control+e')
  await live.waitFor()
  await checkCopy(live, selection)
  await key('Control+e')
  await read.waitFor()
  console.log(
    'PASS ordinary, original and mixed copy, partial, reverse, tabs, whitespace and zero-width space',
  )
  for (const compare of [false, true]) {
    if (compare) {
      await page.getByRole('button', { name: '设置中心', exact: true }).click()
      await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
      await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
    }
    for (const [index, row, col, at] of cases) {
      const p = await position(index, row, col)
      await page.mouse.dblclick(p.x, p.y)
      await (compare ? page.locator('.writer') : live).waitFor()
      await page.keyboard.insertText('试')
      await key('Control+s')
      await saved()
      assert(
        fs.readFileSync(file).equals(bytes(text.slice(0, at) + '试' + text.slice(at))),
        JSON.stringify({ compare, index, row, col, at }),
      )
      await key('Control+z')
      await key('Control+e')
      await read.waitFor()
      await saved()
      assert(fs.readFileSync(file).equals(bytes(text)), 'exact undo after code edit')
    }
    console.log(
      'PASS',
      compare ? 'comparison' : 'inline',
      cases.length,
      'code positions, insertion, undo and exact BOM/CRLF',
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
