import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { enter, listErase, listEdit, quoteErase } from '../src/writing.ts'
import { indentLines } from '../src/lineCommands.ts'
import { moveFormula, moveMedia, movedOffset, reverseMove } from '../src/mediaMove.ts'

// Use the release parser with a deterministic document directory; no native host or test files are needed.
const bundle = await build({
  stdin: {
    contents:
      "export {parse,preview,liveParser} from './src/markdown';export {prepareImages,pictureNames,afterRefresh,relocateImages} from './src/attachments';export {docs} from './store'",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
  external: ['mermaid'],
  plugins: [
    {
      name: 'test-folder',
      setup(build) {
        build.onResolve({ filter: /^\.\/store$/ }, () => ({ path: 'folder', namespace: 'fixture' }))
        build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          resolveDir: process.cwd(),
          contents:
            "import {resolve} from './src/model'; export const folder=()=> 'D:/Docs'; export const docs={}; export const pictureFile=src=>resolve(src,folder())",
        }))
      },
    },
  ],
})
const { parse, preview, liveParser, pictureNames, prepareImages, afterRefresh, relocateImages, docs } =
  await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  )
{
  const file = 'jun-' + 'a'.repeat(32) + '.png'
  const asset = { path: 'D:/Docs/img/' + file, hash: 'A'.repeat(64) }
  const m = { path: 'D:/Docs/原稿.md', assets: [asset] }
  const attached = (text) => prepareImages(m, undefined, text, 'D:/共享/稿件.md').images.map((a) => a.path)
  for (const literal of [
    'img/' + file,
    '~~~md\n![图](img/' + file + ')\n~~~',
    '`![图](img/' + file + ')`',
    '[unused]: img/' + file,
    '![图](https://example.org/img/' + file + ')',
  ]) {
    assert.deepEqual(attached(literal), [])
  }
  for (const source of [
    '![图](<./img/' + file + '>)',
    '![图][x]\n\n[x]: img/' + file,
    '![[img/' + file + '|300]]',
  ]) {
    assert.deepEqual(attached(source), [asset.path])
    assert.deepEqual(pictureNames(source), [file])
  }
  for (const link of ['[原图](img/' + file + ')', '[原图][x]\n\n[x]: img/' + file, '[[img/' + file + ']]']) {
    assert.deepEqual(pictureNames(link), [], 'a link does not grant cloud upload')
    assert.deepEqual(attached(link), [asset.path], 'local Save As keeps managed picture links')
  }
  const old = { ...asset, path: 'D:/Old/img/' + file }
  const second = 'jun-' + 'f'.repeat(32) + '.png'
  const saved = { [file]: old, [second]: { path: 'D:/Old/img/' + second, hash: asset.hash } }
  const reference = '![照片](./img/' + file + ')'
  docs.photo = { heldImages: saved }
  const render = (text) => preview(text, 'photo')[0].html
  assert(render(reference).includes(old.path))
  assert(!render('![图](D:/Docs/img/' + file + ')').includes(old.path))
  assert(!render('![图](../Docs/img/' + file + ')').includes(old.path))
  assert.doesNotThrow(() => render('![图](constructor)'))
  docs.photo.heldImages = afterRefresh(saved, reference)
  assert.deepEqual(docs.photo.heldImages, { [second]: saved[second] })
  assert(!render(reference).includes(old.path))
  const relocated = { path: 'D:\\新稿.md', assets: [old] }
  assert(relocateImages(relocated))
  assert.equal(relocated.assets[0].path, 'D:\\img\\' + file)
  assert.equal(old.path, 'D:/Old/img/' + file)
  assert(!relocateImages(relocated))
  console.log('PASS local picture links, inline, reference and Wiki images, no literal or link upload')
}
const cached = preview('原文', 'recent')
for (const live of [false, true]) {
  for (const [before, after] of [
    ['注释[^1]\n\n[^1]: 尾注\n\n最后', '注释[^1]\n\n[^1]: 尾注\n\n最后一段'],
    ['- 项目\n\n段落', '- 项目\n\n  段落'],
    ['1. \n\n\n1. 早餐', '1. 早起\n\n\n1. 早餐'],
    ['- \n\n\n- 看书', '- \n\n- 看书'],
    ['- 父\n  - 子\n- \n\n    \n\n- 末', '- 父\n  - 子\n- 续\n\n- 末'],
    ['1. 项目\n\n# 标题', '1. 项目\n\n   # 标题'],
    ['- 项目\n\n段落', '- 项目\n\n 段落'],
    ['1. 项目\n\n段落', '1. 项目\n\n  段落'],
    ...[
      '示例 data-start="42" data-end="50"',
      '~~~text\ndata-start="42"\n~~~',
      '![图](a.png) data-end="50"',
    ].map((literal) => ['前\n\n' + literal, '前面\n\n' + literal]),
  ]) {
    const render = liveParser('edge', live)
    render(before)
    assert.deepEqual(render(after), parse(after, 'edge', live), JSON.stringify({ before, after, live }))
    assert.deepEqual(render(before), parse(before, 'edge', live))
  }
}
console.log('PASS last-block edits preserve footnotes and indentation can rejoin a preceding list')
assert.equal(preview('原文', 'recent'), cached)
assert.deepEqual(preview('更改', 'recent'), parse('更改', 'recent'))
const fresh = preview('更改', 'recent')
for (let i = 0; i < 6; i++) preview('其他篇目', 'item' + i)
assert.notEqual(preview('更改', 'recent'), fresh)
console.log('PASS reused preview, changed content invalidation and bounded eviction')

// Reparse the same document independently after every edit. A reference
// definition may be in another section or follow the block being edited.
for (const live of [false, true]) {
  const head = '## 路线\n\n'
  const tail = '\n\n## 终点\n\n[路]: <https://example.org/route> "路程"\n\n[花]: 花.svg\n'
  for (const [content, back = ''] of [
    ['沿岸看[花](#山花)'],
    ['沿岸看[[山花]]'],
    ['沿岸看[花园][路]'],
    ['沿岸看![园子][花]'],
    ['沿岸看[花园][路]，下一站看[路]'],
    ['沿岸看风景\n后面有座桥'],
    ['沿岸看风景  \n**过桥**'],
    ['~~~text\n沿岸的记录\n[路]: /示范\n[^甲]: 标注\n~~~'],
    ['- 沿岸看[花园][路]\n- 过桥'],
    ['## 沿岸看[路]'],
    ['沿岸看[路]', '\n\n观鸟[^甲]\n\n末段\n\n[^甲]: 北面的小岛'],
    ['沿岸看风景', '\n\n观鸟[^甲]\n\n末段\n\n[^甲]: 套在末尾的表\n\n    |列|值|\n    |--|--|\n    |甲|乙|\n'],
  ]) {
    const render = liveParser('local', live)
    const text = head + content + tail + back
    let last = render(text)
    for (const part of ['沿岸的', '沿岸的路上', '沿岸', '沿河']) {
      const next = text.replace('沿岸', part)
      const result = render(next)
      assert.deepEqual(result, parse(next, 'local', live), next)
      assert.equal(result[0], last[0], 'reparsed an unrelated heading for ' + content)
      last = result
    }
  }
  for (const [old, next] of [
    ['沿岸看[路]', '沿岸看[花]'],
    ['沿岸看[图]', '沿岸看[路]'],
    ['沿岸看[路]', '沿岸看[图]'],
    ['沿岸看[路]', '沿岸看[路]\n\n[路]: /new'],
    ['沿岸看[路]\n\n[路]: /new', '沿岸看[路]'],
    ['沿岸看[路]', '[路]: /first\n沿岸看[路]'],
    ['引言[^甲]\n\n正文', '引言[^乙]\n\n正文'],
    ['正文', '正文^[插入的尾注]'],
    ['沿岸看[路]\n桥', '沿岸看[路]\n---'],
    ['沿岸看[路]\n桥', '沿岸看[路]\n# 桥'],
    ['沿岸看[路]\n桥', '沿岸看[路]\n~~~js\n桥'],
    ['甲\n乙', '甲\n> 乙'],
    ['甲\n乙', '甲\n\n- 项'],
    ['甲\n乙', '甲\n\n[^甲]: 修改'],
    ['- [路]', '- [路]\n\n  [路]: /other'],
  ]) {
    const render = liveParser('global', live)
    for (const body of [old, next, old]) {
      const input = head + body + tail + '\n\n引用[^甲]和[^乙]及[路]\n\n[^甲]: 山\n\n[^乙]: 水'
      assert.deepEqual(render(input), parse(input, 'global', live), input)
    }
  }
  const render = liveParser('moved', live)
  for (const value of ['初稿', '比初稿更长', '初稿']) {
    const input = '开头[^甲]\n\n[^甲]: 表格\n\n    |列|值|\n    |--|--|\n    |甲|乙|\n\n' + value + '\n\n结束'
    assert.deepEqual(render(input), parse(input, 'moved', live))
  }
}
console.log(
  'PASS local typing with links, soft breaks, definitions, moved footnote tables and full parse parity',
)

// Measure parsing only. Timings are diagnostic; output equivalence is mandatory.
{
  const text = '一段\n\n![图](<含 空格.png>)\n\n$$x$$\n\n- [ ] 任务\n\n'.repeat(660)
  const render = liveParser('mixed', false)
  render(text)
  const incremental = [],
    full = []
  for (let i = 1; i <= 7; i++) {
    const next = '文字'.repeat(i) + text
    const start = performance.now()
    const projected = render(next)
    const middle = performance.now()
    const expected = parse(next, 'mixed', false)
    incremental.push(Math.round(middle - start))
    full.push(Math.round(performance.now() - middle))
    assert.deepEqual(projected, expected)
  }
  console.log('PASS 5280 lines, preview incremental/full (ms)', incremental.join(','), full.join(','))
}

// Drag a real parsed block away and back. A hidden separator is a
// delimiter, never an additional user-authored line at either end.
let journeys = 0
for (const live of [true, false]) {
  for (const f of ['$$x*x$$', '$$\na+b\n$$']) {
    for (const [left, right, delimiter] of [
      ['- 甲\n  - 乙', '1啊', true],
      ['- 甲\n  - 乙', '1啊\n\n- 继续', true],
      ['> 引用', '正文', true],
      ['段落', '2. 接上文', true],
      ['段落', '另一行', false],
      ['# 小节', '段落', false],
      ['~~~js\nx\n~~~', '段落', false],
      ['- 前', '- 后', false],
      ['$$a$$', '$$b$$', false],
    ]) {
      for (let above = 0; above <= 2; above++)
        for (let below = 0; below <= 2; below++) {
          const start = left + '\n'.repeat(above + 1)
          const end = '\n'.repeat(below + 1) + right + '\n$$z$$'
          const original = start + f + end
          const originalBlocks = parse(original, 'doc', live)
          assert(
            originalBlocks.some(
              (b) => b.type === 'math' && b.from === start.length && b.to === start.length + f.length + 1,
            ),
            original,
          )
          const away = moveFormula(original, originalBlocks, start.length, f, original.length)
          assert.equal(away.text, start + end.slice(delimiter ? 0 : 1) + '\n' + f)
          const blocks = parse(away.text, 'doc', live)
          const returned = moveFormula(away.text, blocks, away.move.to, f, start.length)
          assert.equal(returned?.text, original)
          for (const pos of [start.length, original.indexOf('$$z$$')]) {
            const shifted = movedOffset(pos, away.move)
            assert.equal(movedOffset(shifted, reverseMove(away.move)), pos)
            assert.equal(movedOffset(shifted, returned.move), pos)
          }
          journeys++
        }
    }
    const children = '- 父\n  - 甲\n  - 乙'
    const original = children + '\n' + f
    const at = children.indexOf('  - 乙')
    const placed = moveFormula(original, parse(original, 'doc', live), children.length + 1, f, at)
    const list = parse(placed.text, 'doc', live)
    assert.equal(list.length, 1)
    assert.deepEqual(
      list[0].items.map((item) => item.parent),
      [undefined, 0, 0],
    )
    assert.match(list[0].html, /class="formula"/)
    const nested = placed.text.slice(at + 2, placed.text.indexOf('\n  - 乙', at))
    assert.equal(moveFormula(placed.text, list, at + 2, nested, placed.text.length, f).text, original)
  }
}
console.log(
  'PASS',
  journeys,
  'display math round trips with authored lines, syntax separators and anchor inversion',
)
// Moving inside the SAME gap does not join its neighbours. Expected
// sources are built from the row positions, independent of parser flags.
let swaps = 0
for (const live of [true, false]) {
  for (const [head, tail] of [
    ['- 甲\n  1. 子项\n     - 乙', '正文'],
    ['> 引用', '正文'],
    ['正文', '2. 续'],
    ['~~~js\nx\n~~~', '~~~\ny\n~~~'],
    ['## 标题', '- 列表'],
  ]) {
    for (const f of ['$$x*x$$', '$$\nx*x\n$$']) {
      const source = (n) => head + '\n'.repeat(n + 1) + f + '\n'.repeat(9 - n) + tail
      for (let n = 0; n <= 8; n++) {
        const original = source(n),
          blocks = parse(original, 'doc', live)
        for (let dest = 0; dest <= 8; dest++) {
          if (n === dest) continue
          const at = head.length + 1 + dest + (dest > n ? f.length + 1 : 0)
          const move = moveFormula(original, blocks, original.indexOf(f), f, at)
          assert.equal(move?.text, source(dest))
          assert.equal(move.move.to, source(dest).indexOf(f))
          swaps++
        }
      }
    }
  }
}
console.log('PASS', swaps, 'moves within gaps including both endpoints')
let crossings = 0
for (const token of ['![图](a.png)', '$x$']) {
  for (const first of ['- 父\n  - 子', '> 引用', '正文', '# 标题']) {
    const lead = first.startsWith('-') || first.startsWith('>') ? '\n' : ''
    const code = '~~~js\nx\n~~~'
    for (const last of ['2. 续', '1. 重新', '- 一级', '正文', '> 引用']) {
      for (let n = 0; n <= 3; n++) {
        const tail = '\n'.repeat(n) + last
        const text = first + '\n' + lead + token + '\n' + code + '\n' + tail
        const blocks = parse(text, 'doc', true)
        const out = moveMedia(
          text,
          text.indexOf(token),
          token,
          text.indexOf(code) + code.length + 1,
          false,
          token,
          blocks,
        )
        const separator = last.startsWith('2.') ? '\n' : ''
        assert.equal(out.text, first + '\n' + code + '\n' + token + '\n' + separator + tail)
        const nodes = parse(out.text, 'doc', true)
        if (/^[12]\./.test(last)) {
          assert.equal(nodes.at(-1).type, 'ordered_list_open')
          assert.equal(nodes.at(-1).items[0].ordinal, Number(last[0]))
        }
        const back = moveMedia(out.text, out.move.to, token, out.text.indexOf(code), false, token, nodes)
        assert.equal(back.text, text)
        crossings++
      }
    }
  }
}
console.log('PASS', crossings, 'picture and inline math cross a fence, preserving order and authored rows')
for (const [text, expected] of [
  ['', 0],
  ['# 中文JunMD测试 1234！', 6],
  ['〇𠀀｜🌱', 2],
  ['- [x] 完成\n- [ ] 待办', 4],
  ['[说明](https://junmd.local/a.md) **好** ![图示](<img/file.png>)', 3],
  ['foo**Bar** baz\nnew', 3],
  ['| 名 | 量 |\n| --- | --- |\n| 甲 | 128 |', 4],
  ['$$ a=b $$\n\n$z$ 和 `let count = 10`', 4],
  ['```js\nconst a = 1\n```', 3],
  ['```mermaid\ngraph LR\nA-->B\n```', 0],
]) {
  for (const live of [true, false])
    assert.equal(
      parse(text, 'id', live).reduce((sum, b) => sum + b.words, 0),
      expected,
      text,
    )
}
console.log(
  'PASS document word totals in reading and writing, Unicode, tables, tasks, code and hidden markup',
)
const doc = [
  '# 开头',
  '写作**测试**',
  '| 名称 | 状态 |\n| --- | ---: |\n| 甲 |  |\n| 乙 | a\\|b |',
  '第一段',
  '- [ ] 待办',
  '![图|120](<demo.png>)',
  '## 后续章节',
  '最后一段',
]
const incremental = liveParser('id')
const incrementalPreview = liveParser('id', false)
let checked = 0
function compare(text) {
  const expected = parse(text, 'id', true)
  const actual = incremental(text)
  assert.deepEqual(actual, expected)
  assert.deepEqual(incrementalPreview(text), parse(text, 'id', false))
  checked++
}
compare(doc.join('\n\n'))
// A paragraph can end at a formula without a separating blank row.
// Check source lengths as well as rendering, especially the second dollar.
const formulaCases = [
  ['表达式 $2 x$ 与 $3 y$', 0, 2],
  ['公式 $12$ 和 $y$。', 0, 2],
  ['公式 $$1+2$$ 和 $$3$$', 0, 2],
  ['$$x^2$$，结果为 $12$', 0, 2],
  ['价格 $12.50 到 $30.00', 0, 0],
  ['$$12$$ > $$2$$', 0, 2],
  ['**公式$$12$$。**继续', 0, 1],
  ['金额$12，另付$30', 0, 0],
  ['金额$12，公式$$x$$', 0, 1],
  ['$$x$$和$$y$$', 0, 2],
  ['行内 $a$$b$', 0, 2],
  ['> 前言\n> $$\n> 13\n> $$', 1, 0],
  ['$$12$\n## 新标题\n后续', 0, 0],
  ['开头$$12$结尾', 0, 0],
  ['金额$12，公式$y$', 0, 1],
  ['$$12$$\n- 123', 1, 0],
  ['$$12$$', 1, 0],
  ['上一行\n$$12$$\n下一行', 1, 0],
  ['上一行\n$$\n12\n$$\n下一行', 1, 0],
  ['$$12$$\n$$34$$', 2, 0],
  ['1. 上一行\n   $$12$$\n2. 下一行', 1, 0],
  ['- 上一行\n$$12$$\n下一行', 1, 0],
  ['> 上一行\n> $$12$$\n> 继续', 1, 0],
  ['说明$$12$$后文', 0, 1],
  ['$$ 12 $$后文', 0, 1],
  ['$$x$$ + $$y$$', 0, 2],
  ['$$a$$$$b$$', 0, 2],
  ['**公式$$12$$。**', 0, 1],
  ['## 标题 $$12$$', 0, 1],
  ['- 文字 $$12$$ 和 $x$。', 0, 2],
  ['|甲|乙|\n|---|---|\n|$$12$$|$y$|', 0, 2],
  ['金额 $12，另付 $20', 0, 0],
  ['价格 $12', 0, 0],
  ['普通$未闭合\n$$12$$', 1, 0],
  ['$$残缺\n## 标题\n正文 $a$', 0, 1],
  ['$$\n~~~\n$$12$$\n~~~', 0, 0],
  ['\\$\\$12\\$\\$', 0, 0],
  ['\x60$$12$$\x60 和 \x60$x$\x60', 0, 0],
  ['$$\\text{\\$12}$$', 1, 0],
  ['行内 $$\\text{\\$12}$$ 和 $x^2$', 0, 2],
  ['$$\\begin{aligned}x&=2\\\\y&=3\\end{aligned}$$', 1, 0],
]
for (const [source, blocks, inline] of formulaCases) {
  for (const live of [false, true]) {
    const result = parse(source, 'id', live)
    const html = result.map((b) => b.html).join('')
    assert.equal((html.match(/class="formula"/g) ?? []).length, blocks, source)
    assert.equal((html.match(/class="inlineFormula"/g) ?? []).length, inline, source)
    assert.equal((html.match(/class="katex"/g) ?? []).length, blocks + inline, source)
    assert.equal((html.match(/data-math-length=/g) ?? []).length, blocks + inline, source)
    assert.doesNotMatch(html, /公式未完成|公式语法有误/, source)
  }
  compare(source)
}
for (const head of ['文字', '文字\n', '- 正文\n  ', '## 标题 ', '']) {
  for (const body of ['$', '$$', '$$1', '$$12', '$$12$', '$$12$$', '$$12$$后', '$$12$$', '$$12', '$$', '']) {
    compare('起点\n\n' + head + body + '\n\n尾部')
  }
}
console.log(
  'PASS',
  formulaCases.length,
  'formula contexts, inline delimiters, interrupted paragraphs and incremental typing',
)
// A partial marker is a lazy list continuation. A confirmed paragraph
// changes block boundaries. Subsequent edits may use the incremental path.
let retractions = 0
for (const outer of ['- ', '1. ', '10) ']) {
  for (const quote of ['', '> ']) {
    const indent = ' '.repeat(outer.length)
    const lead = quote + outer + '一级\n' + quote + indent + '- 二级\n'
    for (const rest of [
      '',
      '\n' + quote + outer + '下项',
      '\n' + quote + '1. 下项',
      '\n' + quote + '~~~\n' + quote + '代码\n' + quote + '~~~',
    ]) {
      for (const column of ['', indent]) {
        const prefix = quote + column
        for (const draft of ['1', '1.', '32)', '123456789', '-', '+', '*', '']) {
          const value = lead + prefix + draft + rest
          const at = (lead + prefix + draft).length
          const apply = (src, op) => src.slice(0, op.from) + op.text + src.slice(op.to)
          const insert = listEdit(
            value,
            parse(value, 'id', true),
            { from: at, to: at, text: '啊' },
            undefined,
            true,
          )
          assert(insert.exit, JSON.stringify(value))
          const next = apply(value, insert)
          compare(value)
          compare(next)
          compare(next.slice(0, insert.caret) + '续' + next.slice(insert.caret))
          compare(next)
          const erase = { from: insert.caret - 1, to: insert.caret, text: '' }
          const cut = listEdit(next, parse(next, 'id', true), erase, insert.exit, true)
          assert.equal(apply(next, cut), value)
          assert.equal(cut.caret, at)
          compare(value)
          retractions++
        }
      }
    }
  }
}
for (const source of [
  '- 一\n\n第二\n续行',
  '- 一\n\n\n第二',
  '- 一\n\n  第二',
  '- 一\n\n~~~\n第二\n~~~',
  '- 一\n\n第二\n\n第三',
]) {
  const from = source.indexOf('第二')
  const op = { from, to: from + 2, text: '' }
  const blocks = parse(source, 'id', true)
  assert.equal(listEdit(source, blocks, op, undefined, false), op)
  if (!source.endsWith('第三')) assert.equal(listEdit(source, blocks, op, undefined, true), op)
}
console.log(
  'PASS',
  retractions,
  'list exit edit/retract round trips, incremental vs full rendering and protected blank lines',
)
for (const idx of [0, 1, 3, 4, 6, 7]) {
  const changes = ['组词', '🙂', '*标记*', '~~划掉~~', '\n换行', '\n\n另一段', '[链接](demo.md)', '\n\n', '']
  for (const value of changes) {
    const copy = doc.slice()
    copy[idx] += value
    compare(copy.join('\n\n'))
  }
}
for (const prefix of ['- ', '9) ', '1. ']) {
  const head = '前言\n\n' + prefix + '第一项\n' + ' '.repeat(prefix.length) + '续行'
  const tail = '\n\n## 后续\n\n![图](<a.png>)\n\n- [x] 已完成\n\n|列|\n|---|\n|值|'
  for (const insert of [
    '',
    '文字',
    ' \x60src/a.ts\x60',
    '\n  ',
    '\n  子项',
    '\n- 新项',
    '\n\n',
    '\n~~~',
    '\n$$',
    '[ref]',
    '',
    '\n  - 嵌套\n    多行',
    '\n\n  另一段',
  ]) {
    compare(head + insert + tail)
  }
}
for (const fence of ['~~~', '```', '~~~~']) {
  const head = '# 巡检\n\n' + fence + 'js title=demo\n',
    tail = '\n' + fence + '\n\n|甲|乙|\n|---|---|\n|1|2|\n\n[ref]'
  for (const body of [
    'let x=1',
    'let x=[1,2]',
    'let x=[1,2]\n// 新增',
    '',
    'x\n' + fence + '\n[ref]: /other',
    '~~~',
    'a\n\nb',
  ])
    compare(head + body + tail)
  compare(head + '修改边界' + tail.replace(fence, ''))
  compare(head + '末尾\n' + fence)
  compare(head + '末尾编辑\n' + fence)
}
for (const live of [false, true]) {
  const unclosed = parse('~~~js\nlet x=1\n    ~~~', 'id', live)[0]
  assert(!unclosed.html.includes('formatCode'))
  assert.equal(unclosed.code[0], 'let x=1\n    ~~~')
  assert.equal(parse('> ~~~js\n> let x=1\n> ~~~', 'id', live)[0].code[0], 'let x=1')
  assert(!parse('~~~js\n~~~', 'id', live)[0].html.includes('data-act="code"'))
}
console.log('PASS literal closing markers, quote prefixes and empty code controls')
const headings = '# 标题\n\n'
const content = Array.from({ length: 900 }, (_, i) => headings + '第' + i + '段文字\n\n段落结尾\n\n').join('')
for (const word of ['a', 'ab', 'abc', '']) compare(content.replace('第0段', '第0段' + word))
console.log(
  'PASS',
  checked,
  'incremental and full Markdown renders, including image, checkbox and table offsets',
)

const blankLocations = (blocks) =>
  blocks.flatMap((block) =>
    [...block.html.matchAll(/data-blank="(\d+)"/g)].map((m) => block.from + Number(m[1])),
  )
for (const [source, offsets] of [
  ['甲\n乙', []],
  ['甲\n\n乙', [2]],
  ['甲\n \t\n\n乙', [2, 5]],
  ['\n\n甲\n\n\n', [0, 1, 4, 5, 6]],
  ['\n\n', [0, 1, 2]],
  ['甲\n\n\n1. 一\n\n\n2. 二', [2, 3, 9, 10]],
  ['- 甲\n\n  乙\n\n- 丙', [4, 9]],
  ['- 甲\n  ', [6]],
  ['- 甲\n  \n- 乙', [6]],
  ['- 一\n \n \n乙', [4, 6]],
  ['~~~\n甲\n\n\n乙\n~~~\n\n\n丙', [14, 15]],
  ['- 甲\n\n\n  ~~~\n  x\n  ~~~\n\n\n  乙', [5, 23]],
  ['|一|\n|---|\n|二|\n\n\n乙', [14, 15]],
  ['[ref]: hidden.md\n\n\n甲', [17, 18]],
  ['> 甲\n>\n> 1. 乙\n>\n> 2. 丙', [5, 14]],
  ['> 甲\n> > 乙\n> >\n>\n> 丙', [13, 15]],
  ['> ~~~\n>\n> ~~~\n> ', [16]],
  ['>\n> ', [1, 4]],
]) {
  for (const live of [false, true]) {
    const blocks = parse(source, 'id', live)
    assert.deepEqual(
      blankLocations(blocks),
      offsets,
      JSON.stringify({ source, live, actual: blankLocations(blocks), offsets }),
    )
    if (!live) assert(!blocks.some((b) => /hidden\.md|data-run=/.test(b.html)))
  }
}
console.log('PASS source offsets for blank lines, list gaps, definitions and literal blocks in both views')

// Check parsed ownership, not just a marker regular expression. The blank
// before a nested list lets it start with any number (including 0 and 9).
function apply(source, op) {
  const text = source.slice(0, op.from) + op.text + source.slice(op.to)
  return [text, op.caret ?? op.from + op.text.length]
}
for (const prefix of ['>', '> ', '> > ', '>> ']) {
  for (const next of ['1. 甲', '- 甲', '- [x] 甲', '正文', '~~~\n' + prefix + '~~~']) {
    const before = prefix + '前文'
    const source = before + '\n' + prefix + next
    for (const soft of [false, true]) {
      const [block] = parse(source, 'quote', true)
      const [added, at] = apply(source, enter(source, before.length, before.length, soft, false, block))
      assert.equal(added, before + '\n' + prefix + '\n' + prefix + next)
      for (const live of [true, false])
        assert(blankLocations(parse(added, 'quote', live)).includes(at), added)
      assert.equal(apply(added, quoteErase(added, at, true))[0], source)
      assert.equal(apply(added, quoteErase(added, before.length, false))[0], source)
    }
  }
}
console.log('PASS quoted prose, ordered, bullet, task and fence boundaries with nested markers')
const lazyQuote = '> 开头\n省略标记的续行'
const lazyEnd = lazyQuote.length
const [lazyBlock] = parse(lazyQuote, 'quote', true)
const [continuedQuote, quoteAt] = apply(
  lazyQuote,
  enter(lazyQuote, lazyEnd, lazyEnd, false, false, lazyBlock),
)
assert.equal(continuedQuote, lazyQuote + '\n> ')
assert.equal(
  apply(
    continuedQuote,
    quoteErase(continuedQuote, quoteAt, true, parse(continuedQuote, 'quote', true)[0]),
  )[0],
  lazyQuote,
)
let listCases = 0
for (const prefix of ['', '> ', '> > ', '- 父\n\n  ', '1. 父\n\n   ', '> 1. 父\n>\n>    ']) {
  const indent = prefix.split('\n').at(-1)
  for (const [marker, next] of [
    ['1. ', '2. '],
    ['5) ', '6) '],
    ['9. ', '10. '],
    ['0. ', '1. '],
    ['- ', '- '],
    ['+ ', '+ '],
    ['* ', '* '],
    ['- [x] ', '- [ ] '],
    ['1. [x] ', '2. [ ] '],
  ]) {
    for (const body of [
      '正文',
      '**强调**结束',
      '标记 `inline`。',
      '测试😀',
      '字段 $x$ 末尾',
      '[链接](a.md) 末尾',
    ]) {
      for (const tail of ['', '\n', '\n\n后文']) {
        const first = prefix + marker + body,
          source = first + tail,
          pos = first.length
        const run = liveParser('test')
        const block = run(source).findLast((b) => b.from <= pos)
        const [added, at] = apply(source, enter(source, pos, pos, false, false, block))
        assert.equal(added, first + '\n' + indent + next + tail)
        const typed = added.slice(0, at) + '续写' + added.slice(at)
        assert.deepEqual(run(typed), parse(typed, 'test', true))
        const [continued, here] = apply(source, enter(source, pos, pos, true, false, block))
        const item = run(continued).findLast((b) => b.from <= here)
        assert.equal(apply(continued, listErase(continued, here, item, true))[0], source)
        assert.equal(apply(continued, enter(continued, here, here, false, false, item))[0], added)
        listCases++
      }
    }
  }
}
console.log('PASS', listCases, 'list starts, nesting, marks, quote prefixes, soft breaks and backspace')

// Assert the intermediate parse, not only the document after text has
// hidden a transient Setext heading or a missing empty item.
let transitions = 0
for (const quote of ['', '> ', '> > ']) {
  for (const parent of ['- ', '* ', '1. ', '10) ', '99. ']) {
    const pad = quote + ' '.repeat(parent.length)
    for (const child of ['-', '+', '*', '1.', '1)']) {
      for (const end of ['', '\n' + quote + parent + '下一项']) {
        const prefix = quote + parent + '上文\n' + pad
        const run = liveParser('markers')
        for (const suffix of ['', child, child + ' ', child + ' 图片', child + ' ', child]) {
          const text = prefix + suffix + end
          const live = run(text)
          assert.deepEqual(live, parse(text, 'markers', true))
          for (const view of [live, parse(text, 'markers')]) {
            const html = view.map((b) => b.html).join('')
            assert(!html.includes('<h2'), text)
            const items = view.flatMap((b) => b.items || [])
            const active = suffix.includes(' ')
            assert.equal(items.length, 1 + Number(active) + Number(!!end), text)
            if (active) assert.equal(items[1].parent, 0, text)
            if (suffix === child) assert(html.includes(child), text)
          }
          transitions++
        }
      }
    }
  }
}
for (const live of [true, false]) {
  for (const underline of ['--', '---', '======']) {
    const [block] = parse('标题\n' + underline, 'markers', live)
    assert.equal(block.level, underline[0] === '=' ? 1 : 2)
  }
  for (const marker of ['-', '+', '*', '1.', '2)']) {
    const block = parse(marker, 'markers', live)[0]
    assert.equal(block.type, 'paragraph_open')
    assert(block.html.includes(marker))
  }
  assert.equal(parse('~~~\n-\n- \n~~~', 'markers', live)[0].code[0], '-\n- ')
}
console.log('PASS', transitions, 'intermediate marker states, ordinary underlines and literal fences')
// Round trip through the actual parser and the mapped selection. Failing
// to move a descendant, changing task state or including the next item
// by mistake must be caught even when the file still renders as a list.
let depthCases = 0
for (const prefix of ['', '> ', '> > ']) {
  for (const start of ['-', '+', '*', 0, 1, 8, 9, 98, 99]) {
    for (const end of [1, 2, 3]) {
      for (const edge of ['body', 'row', 'start-of-next']) {
        const lines = []
        for (let i = 0; i < 5; i++) {
          const marker = typeof start === 'string' ? start + ' ' : start + i + '. '
          const pad = prefix + ' '.repeat(marker.length)
          lines.push(
            prefix + marker + '项目' + i,
            pad + '正文' + i,
            pad + '- [x] 子项' + i,
            pad + '  1. 后代' + i,
          )
        }
        const value = lines.join('\n')
        const from = value.indexOf('项目1') + 2
        const to =
          edge === 'body'
            ? value.indexOf('正文' + end) + 2
            : edge === 'row'
              ? value.indexOf('后代' + end) + 3
              : value.lastIndexOf('\n', value.indexOf('项目' + (end + 1))) + 1
        const old = parse(value, 'depth', true)
        const down = indentLines(value, old, from, to, false)
        assert(down)
        const [moved] = apply(value, down)
        const tree = parse(moved, 'depth', true)
        assert.equal(tree.length, 1, moved)
        const items = tree[0].items
        assert.equal(items.length, 15, moved)
        for (let i = 0; i < 5; i++) {
          const at = i * 3
          assert.equal(items[at].parent, i && i <= end ? 0 : undefined, moved)
          assert.equal(items[at + 1].parent, at, moved)
          assert.equal(items[at + 2].parent, at + 1, moved)
        }
        const up = indentLines(moved, tree, down.caret, down.end, true)
        assert(up, moved)
        assert.equal(apply(moved, up)[0], value)
        assert.deepEqual([up.caret, up.end], [from, to])
        depthCases++
      }
    }
  }
}
console.log('PASS', depthCases, 'indent and outdent round trips with subtree and selection checks')

// A marker-less line may visually belong to any ancestor. Walk through
// every stop in both directions while the parser sees a lazy continuation.
let stops = 0
for (const quote of ['', '> ', '> > ']) {
  for (const start of ['- ', '10. ', '9) ']) {
    const columns = [quote]
    const lines = []
    for (let depth = 0; depth < 6; depth++) {
      const token = depth === 0 ? start : ['1) ', '+ ', '1. '][depth % 3]
      const prefix = columns.at(-1)
      lines.push(prefix + token + '正文')
      columns.push(prefix + ' '.repeat(token.length))
      for (const marker of ['', '-', '1', '123.', '3)']) {
        const base = lines.join('\n') + '\n'
        let doc = base + prefix + marker
        for (const out of [true, false]) {
          for (let i = out ? depth : 0; out ? i > 0 : i <= depth; i += out ? -1 : 1) {
            const parsed = parse(doc, 'stops', true)
            const op = indentLines(doc, parsed, doc.length, doc.length, out)
            assert.ok(op, JSON.stringify({ doc, out, i }))
            const [next, at] = apply(doc, op)
            assert.equal(next, base + columns[i + (out ? -1 : 1)] + marker)
            assert.equal(at, next.length)
            if (out && !marker) {
              const del = listErase(doc, doc.length, parsed.at(-1), true)
              assert.ok(del, doc)
              assert.equal(apply(doc, del)[0], next)
            }
            doc = next
            stops++
          }
        }
      }
    }
  }
}
console.log('PASS', stops, 'unmarked and partial rows through mixed list and quote depths')

{
  const wordRe = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}]\p{M}*)+/gu
  const exact = (s) => [...s.matchAll(wordRe)].length
  for (const s of [
    '中文，英文 hello123！。；：「」',
    'ＡＢＣ ０１２３ ａｂｃ 々〇 〻',
    'e\u0301 cafe\u0301 naïve',
    '🧭 𠮷 🍃 中文',
    'Hello-world_test/2026 "quote" (ok)',
    '日本語テスト カタカナ ﾊﾝｶｸ',
  ]) {
    const blocks = parse(s, 'words-test')
    assert.equal(
      blocks.reduce((sum, b) => sum + b.words, 0),
      exact(s),
      'word count mismatch: ' + s,
    )
  }
  const base = [
    '# 标题一',
    '第一段文字，包含**加粗**和说明。',
    '> 引用第一行\n> 引用第二行',
    '| 列A | 列B |\n| --- | --- |\n| 1 | 2 |',
    '末尾段落。',
  ].join('\n\n')
  const inc = liveParser('inc-parity', true)
  const check = (next) => {
    const got = inc(next)
    const want = parse(next, 'inc-parity', true)
    assert.deepEqual(
      got.map(({ from, to, html, words, plain }) => ({ from, to, html, words, plain })),
      want.map(({ from, to, html, words, plain }) => ({ from, to, html, words, plain })),
    )
  }
  inc(base)
  const splitAt = base.indexOf('包含')
  check(base.slice(0, splitAt) + '\n\n' + base.slice(splitAt))
  check(base)
  check('##' + base.slice(1))
  const qAt = base.indexOf('引用第二行')
  check(base.slice(0, qAt) + '补充' + base.slice(qAt))
  const tAt = base.indexOf('| 1 | 2 |') + 2
  check(base.slice(0, tAt) + '9' + base.slice(tAt + 1))
  // flow() footnote_ref, exact backtick code_inline, multi-line code_inline
  for (const sample of [
    'Hello[^1] **bold** text\n\n[^1]: body',
    '`a `` b` **bold**',
    '``a ``` b`` **bold**',
    '`foo\nbar` **bold**',
  ]) {
    const out = parse(sample, 'flow-edge', true)
    assert(out.length >= 1, sample)
    if (sample.includes('**bold**') && !sample.includes('\nbar')) {
      assert(out[0].html.includes('<strong>'), 'expected bold tag preserved for: ' + sample + '\n' + out[0].html)
    }
    if (sample.includes('[^1]')) {
      assert(out[0].html.includes('[^1]'), 'expected footnote marker preserved: ' + out[0].html)
      assert(!/class="notation"[^>]*>\[\^/.test(out[0].html), 'footnote marker must not be hidden: ' + out[0].html)
    }
  }
  // liveParser indented code_block merge across blank line
  const codeInc = liveParser('code-merge', true)
  const c1 = '    code1\n\ncode2\n'
  const c2 = '    code1\n\n    code2\n'
  codeInc(c1)
  assert.deepEqual(
    codeInc(c2).map(({ from, to, type, html }) => ({ from, to, type, html })),
    parse(c2, 'code-merge', true).map(({ from, to, type, html }) => ({ from, to, type, html })),
  )
  console.log('PASS word count Unicode parity and multi-block incremental parse parity')
}
