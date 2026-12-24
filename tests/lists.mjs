import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { PNG } from 'pngjs'

const dir = fs.mkdtempSync(path.join(root, 'lists-'))
const fixture = [
  '- 关键修复：第一行',
  '  已在 `lib/agent-runtime/{types.ts,pi/ai-sdk-compat.ts,pi/model-adapter.ts}` 增加受控兼容层：',
  '  模型绑定携带可执行工具声明，DeepSeek `/chat/completions` 缺少 `tools` 时注入标准',
  '- 验证日志',
  '',
  '1. 序号起点',
  '   第二行',
  '2. 下一个',
  '',
  '- 第一段\n\n  后一段',
  '- 新的一项',
  '',
  '尾声',
].join('\n')
const disk = (s) => s.replaceAll('\n', '\r\n')
const file = path.join(dir, '混排.md')
fs.writeFileSync(file, disk(fixture))
const { page, quit, errors } = await launch([file], path.basename(dir) + '/data')
const settle = () =>
  page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
const saved = async () => {
  await page.locator('.paper.read').waitFor()
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  await settle()
}
const finish = async () => {
  const b = await page.locator('.preview .scroll').boundingBox()
  await page.mouse.dblclick(b.x + 9, b.y + 13)
  await saved()
}
async function measure(words) {
  return page.locator('.paper').evaluate((root, words) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const obj = {}
    const b = root.getBoundingClientRect()
    while (w.nextNode()) {
      const t = w.currentNode
      for (const x of words) {
        const i = t.data.indexOf(x)
        if (i < 0) continue
        const r = new Range()
        r.setStart(t, i)
        r.setEnd(t, i + x.length)
        const hit = r.getBoundingClientRect()
        obj[x] = [hit.left - b.left, hit.top - b.top, hit.width, hit.height]
      }
    }
    return obj
  }, words)
}
async function hit(word, after = true) {
  const pos = await page.locator('.paper.read').evaluate(
    (root, { word, after }) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (w.nextNode()) {
        const t = w.currentNode,
          i = t.data.indexOf(word)
        if (i < 0) continue
        const r = new Range()
        const at = after ? i + word.length - 1 : i
        r.setStart(t, at)
        r.setEnd(t, at + 1)
        const b = r.getBoundingClientRect()
        return [after ? b.right - 1 : b.left + 1, b.top + b.height / 2]
      }
      throw Error('Missing ' + word)
    },
    { word, after },
  )
  await page.mouse.dblclick(...pos)
  await page.locator('.paper.live,.writer').first().waitFor()
  await settle()
}
let count = 0
const image = '![图](<图.svg>)'
fs.writeFileSync(
  path.join(dir, '图.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="230"><rect width="100%" height="100%" fill="#678"/></svg>',
)
const pastePictures =
  (count = 1) =>
  async () => {
    await page.evaluate((value) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', value)
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
    }, Array(count).fill(image).join('\n\n'))
    await page.waitForFunction(
      () =>
        document.querySelector('.writer')?.value.includes('![图]') ||
        document.querySelector('.photo img')?.naturalWidth,
    )
    await settle()
  }
async function checkPhotos(count = 1) {
  const pics = page.locator('.paper .photo')
  assert.equal(await pics.count(), count)
  assert(
    await pics.evaluateAll((nodes) => {
      const row = nodes[0].closest('li')
      if (!row || nodes.some((n) => n.closest('li') !== row)) return false
      const rect = nodes[0].getBoundingClientRect(),
        box = row.getBoundingClientRect()
      return Math.abs(rect.top - box.top) < 2 && rect.right <= box.right + 1
    }),
    'Photos must belong to one item and start on the marker line',
  )
}
const key = (k) => page.keyboard.press(k)
async function trial(md, word, keys, expected, mode = 'live') {
  const name = '列表-' + ++count + '.md'
  const sample = path.join(dir, name)
  fs.writeFileSync(sample, disk(md))
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    sample,
  )
  await page.waitForFunction((name) => document.querySelector('.filename')?.textContent.includes(name), name)
  await saved()
  if (mode === 'raw') {
    await page
      .locator('button')
      .filter({ hasText: /^源码$/ })
      .first()
      .click()
    await page.locator('.writer').evaluate(
      (n, at) => {
        n.focus()
        n.setSelectionRange(at, at)
      },
      md.indexOf(word) + word.length,
    )
  } else await hit(word)
  let blank
  for (const op of keys) {
    if (typeof op === 'function') {
      await op()
      continue
    }
    if (op.startsWith('=')) {
      const text = op.slice(1)
      await page.keyboard.insertText(text)
      if (blank) {
        const [x, y] = (await measure([text]))[text]
        assert(
          Math.abs(x - blank[0]) < 1 && Math.abs(y - blank[1]) < 1,
          'Caret moved on input ' + JSON.stringify({ word, text, x, y, blank }),
        )
      }
    } else await key(op)
    blank = undefined
    if (mode === 'live' && op === 'Shift+Enter') {
      blank = await page.locator('.paper.live').evaluate((root) => {
        const sel = getSelection().getRangeAt(0)
        if (!sel.startContainer.parentElement.closest('li .mdLine'))
          throw Error('Missing continuation line in list')
        const r = sel.getBoundingClientRect(),
          b = root.getBoundingClientRect()
        return [r.x - b.x, r.y - b.y]
      })
    }
  }
  if (mode === 'live') await finish()
  else {
    if (mode === 'raw')
      await page
        .locator('button')
        .filter({ hasText: /^源码$/ })
        .first()
        .click()
    else await key('Control+e')
    if (await page.locator('.writer').count()) await key('Control+e')
    await saved()
  }
  assert.equal(fs.readFileSync(sample, 'utf8'), disk(expected), 'trial ' + count + ' ' + mode)
  console.log('PASS', count, mode, word, keys)
}
try {
  await page.setViewportSize({ width: 1530, height: 900 })
  await saved()
  const words = ['已在', '层：', '模型绑定', '第一段', '后一段', '第二行']
  for (const width of [1530, 935]) {
    await page.setViewportSize({ width, height: 900 })
    await settle()
    const read = await measure(words)
    assert.equal(Object.keys(read).length, words.length)
    assert(read['模型绑定'][1] > read['层：'][1])
    assert(read['后一段'][1] - read['第一段'][1] > 50)
    await hit('模型绑定', false)
    const live = await measure(words)
    assert.deepEqual(live, read)
    await finish()
    assert.deepEqual(await measure(words), read)
    assert.equal(fs.readFileSync(file, 'utf8'), disk(fixture))
    console.log('PASS same line geometry at', width, read)
  }
  await page.setViewportSize({ width: 1530, height: 900 })
  await trial(
    '1. 甲\n   续行\n2. 乙\n3. 丙',
    '续行',
    ['Enter', '=补充'],
    '1. 甲\n   续行\n2. 补充\n3. 乙\n4. 丙',
  )
  await trial('- 甲\n- 乙', '甲', ['Shift+Enter', '=续行', 'Enter', '=新增'], '- 甲\n  续行\n- 新增\n- 乙')
  await trial('9) 甲乙', '甲', ['Enter'], '9) 甲\n10) 乙')
  await trial(
    '- 父项\n  + 子项\n    续段',
    '续段',
    ['Enter', '=同层', 'Enter', 'Enter', '=外层'],
    '- 父项\n  + 子项\n    续段\n  + 同层\n- 外层',
  )
  await trial('> * [x] 完成\n>   续行', '续行', ['Enter', '=任务'], '> * [x] 完成\n>   续行\n> * [ ] 任务')
  await trial('1. 主项\n2. 其他', '主项', ['Enter', 'Enter', '=正文'], '1. 主项\n\n正文\n\n2. 其他')
  await trial(
    '1. 甲\n\n   续段',
    '续段',
    ['Enter', '=条目', 'Enter', 'Enter', '=正文'],
    '1. 甲\n\n   续段\n2. 条目\n\n正文',
  )
  await trial('~~~text\n- 示例\n~~~', '示例', ['Enter', '=代码'], '~~~text\n- 示例\n代码\n~~~')
  await trial('- 开头', '开头', ['Shift+Enter', '=第二行', 'Enter', '=下一项'], '- 开头\n  第二行\n- 下一项')
  await trial('- 头部\n  尾部', '尾部', ['Enter', 'Control+z'], '- 头部\n  尾部')
  await trial('- 甲\n  续行', '续行', ['Shift+Enter', 'Backspace', '=合并'], '- 甲\n  续行合并')
  await trial(
    '- 甲\n- 二',
    '甲',
    ['Shift+Enter', 'Shift+Enter', '=续行', 'Enter', '=第三'],
    '- 甲\n  \n  续行\n- 第三\n- 二',
  )
  await trial('- 父项\n  - 子项\n- 乙', '父项', ['Enter', '=插入'], '- 父项\n- 插入\n  - 子项\n- 乙')
  await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Backspace', '=丙'], '1. 甲\n\n丙\n\n2. 乙')
  await trial(
    '8. 甲\n9. 乙\n   - 子项\n10. 丙',
    '甲',
    ['Enter', '=插入'],
    '8. 甲\n9. 插入\n10. 乙\n    - 子项\n11. 丙',
  )
  await trial('> > 1. 甲\n> >    续行', '续行', ['Enter', '=乙'], '> > 1. 甲\n> >    续行\n> > 2. 乙')
  await trial('> > 1. 甲\n> >    续行', '甲', ['Delete', '=接'], '> > 1. 甲接续行')
  await trial('> 1. 甲\n> 2. 乙\n> 3. 丙', '乙', ['Home', 'Backspace'], '> 1. 甲\n> 乙\n> 2. 丙')
  await trial('> 甲\n> 乙', '乙', ['Home', 'Backspace', '=续'], '> 甲续乙')
  await trial('> 段末\n> 1. 首项', '段末', ['Enter', 'Enter', '=新行'], '> 段末\n> \n> 新行\n> 1. 首项')
  await trial('> 开头\n续行\n> - 列表', '续行', ['Enter', 'Backspace'], '> 开头\n续行\n> - 列表')
  await trial('> > 段末\n> > - 甲', '段末', ['Shift+Enter', '=续行'], '> > 段末\n> > 续行\n> > - 甲', 'raw')
  await trial('- **加粗**', '加粗', ['End', 'Enter', '=第二项'], '- **加粗**\n- 第二项')
  await trial('- 甲\n   文字', '文字', ['Home', 'Backspace', '=合并'], '- 甲合并文字')
  await trial(
    '- 甲\n  一行 \x60行内编号\x60',
    '行内编号',
    ['End', 'Enter', '=第二项'],
    '- 甲\n  一行 \x60行内编号\x60\n- 第二项',
  )
  await trial('* 任务\n* 第二', '任务', ['Enter', 'Enter', '=正文'], '* 任务\n\n正文\n\n* 第二')
  await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Enter', 'Backspace', '=续行'], '1. 甲续行\n2. 乙')
  await trial('- 甲\n  换行', '换行', ['Shift+Enter', 'Enter', '=续写'], '- 甲\n  换行\n- 续写')
  await trial(
    '1. 甲\n   - 乙\n2. 原项',
    '乙',
    ['Enter', 'Enter', '=父级'],
    '1. 甲\n   - 乙\n2. 父级\n3. 原项',
  )
  await trial(
    '- 标题\n  正文',
    '正文',
    ['Enter', 'Control+z', 'Control+y', '=续写'],
    '- 标题\n  正文\n- 续写',
  )
  await trial('- 内容\n  另行', '内容', ['Delete', '=加'], '- 内容加另行')
  await trial(
    '- [x] 完成',
    '完成',
    ['Enter', '=新待办', 'Enter', 'Enter', '=退出'],
    '- [x] 完成\n- [ ] 新待办\n\n退出',
  )
  await trial('1. 甲\n1. 乙', '乙', ['Enter', '=丙'], '1. 甲\n1. 乙\n3. 丙')
  await trial('09) 测试', '测试', ['Enter', '=成功'], '09) 测试\n10) 成功')
  await trial(
    '- 父项\n  - 子项\n  - 乙',
    '子项',
    ['Shift+Enter', '=继续', 'Enter', '=下一项'],
    '- 父项\n  - 子项\n    继续\n  - 下一项\n  - 乙',
  )
  await trial('    - 代码', '代码', ['Enter', '=代码原样'], '    - 代码\n    代码原样')
  await trial(
    '1. 父项\n   - 本项',
    '本项',
    ['Shift+Enter', '=子项续行', 'Enter', '=子项同级'],
    '1. 父项\n   - 本项\n     子项续行\n   - 子项同级',
  )
  await trial('1. 序号\n   续行', '续行', ['Enter', '=尾部'], '1. 序号\n   续行\n2. 尾部', 'raw')
  const select = (start, end) => async () => {
    await page.locator('.paper.live').evaluate(
      (root, [start, end]) => {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const r = new Range()
        while (w.nextNode()) {
          const n = w.currentNode
          if (n.data.includes(start)) r.setStart(n, n.data.indexOf(start))
          if (n.data.includes(end)) r.setEnd(n, n.data.indexOf(end) + end.length)
        }
        const sel = getSelection()
        sel.removeAllRanges()
        sel.addRange(r)
      },
      [start, end],
    )
    await settle()
  }
  const hierarchy = '1. 甲\n2. 乙\n   - 子项\n     续行\n3. 丙\n4. 丁'
  const nested = '1. 甲\n   1. 乙\n      - 子项\n        续行\n2. 丙\n3. 丁'
  const both = '1. 甲\n   1. 乙\n      - 子项\n        续行\n   2. 丙\n2. 丁'
  for (const mode of ['live', 'raw']) {
    await trial('1. 容器\n2. 服务', '容器', ['Enter', 'Enter'], '1. 容器\n\n2. 服务', mode)
    await trial('- 容器\n- 服务', '容器', ['Enter', 'Enter'], '- 容器\n\n- 服务', mode)
    await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Enter', '=正文'], '1. 甲\n\n正文\n\n2. 乙', mode)
    await trial(hierarchy, '乙', ['Tab'], nested, mode)
    await trial(nested, '乙', ['Shift+Tab'], hierarchy, mode)
    await trial(hierarchy, '乙', ['Control+]', '=文'], nested.replace('乙', '乙文'), mode)
    await trial(nested, '乙', ['Control+['], hierarchy, mode)
    await trial(hierarchy, '乙', ['Tab', 'Control+z'], hierarchy, mode)
    await trial(hierarchy, '甲', ['Tab'], hierarchy, mode)
    await trial('9. 甲\n10. 乙\n11. 丙\n    - 子', '乙', ['Tab'], '9. 甲\n   1. 乙\n10. 丙\n    - 子', mode)
    await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Tab', '=新项'], '1. 甲\n   1. 新项\n2. 乙', mode)
  }
  await trial(hierarchy, '乙', [select('乙', '丙'), 'Tab'], both)
  await trial(hierarchy, '乙', [select('乙', '丙'), 'Tab', 'Shift+Tab'], hierarchy)
  await trial('- 甲\n- 乙\n- 丙', '乙', ['Tab', 'Shift+Tab', '=末'], '- 甲\n- 乙末\n- 丙')
  await trial('> 1. 甲\n> 2. 乙\n> 3. 丙', '乙', ['Tab'], '> 1. 甲\n>    1. 乙\n> 2. 丙')
  await trial('1. 甲\n   1. 子\n2. 乙\n3. 丙', '乙', ['Tab'], '1. 甲\n   1. 子\n   2. 乙\n2. 丙')
  await trial('1. 甲\n2. 乙\n   - [x] 子\n3. 丙', '乙', ['Tab'], '1. 甲\n   1. 乙\n      - [x] 子\n2. 丙')
  await trial('1. 甲\n   1. 乙\n      - 子\n2. 丙', '乙', ['Shift+Tab'], '1. 甲\n2. 乙\n   - 子\n3. 丙')
  await trial(
    '1. 甲\n2. 乙\n3. 丙',
    '乙',
    ['Tab', 'Shift+Tab', 'Enter', '=新项'],
    '1. 甲\n2. 乙\n3. 新项\n4. 丙',
  )
  await trial('- 头\n- 第二\n  - 子\n- 尾', '第二', ['Tab'], '- 头\n  - 第二\n    - 子\n- 尾')
  await trial('- 头\n- 第二\n  续行\n- 尾', '续行', ['Tab'], '- 头\n  - 第二\n    续行\n- 尾')
  await trial('内容', '内容', ['Control+2'], '## 内容')
  await trial('内容', '内容', ['Control+Shift+['], '1. 内容')
  await trial('内容', '内容', ['Control+Shift+]'], '- 内容')
  await trial('内容', '内容', [select('内', '容'), 'Control+b'], '**内容**')
  await trial('内容', '内容', [select('内', '容'), 'Control+Shift+k'], '~~~\n内容\n~~~')
  await trial('内容', '内容', [select('内', '容'), 'Control+Shift+m'], '$$内容$$')
  await trial('1. 甲\n1. 乙\n1. 丙', '甲', ['Enter', '=新项'], '1. 甲\n2. 新项\n3. 乙\n4. 丙')
  await trial('1. 甲\n2. 乙\n3. 丙', '乙', ['Home', 'Backspace'], '1. 甲\n乙\n2. 丙')
  await trial('1. 甲\n2. 乙\n   - 子项\n3. 丙', '乙', ['Control+Shift+]'], '1. 甲\n- 乙\n  - 子项\n3. 丙')
  await trial(
    '- 甲\n- 乙\n  - [x] 子项\n    续行\n- 丙',
    '乙',
    [select('甲', '丙'), 'Control+Shift+['],
    '1. 甲\n2. 乙\n   1. [x] 子项\n      续行\n3. 丙',
  )
  await trial(
    '- 甲\n- 乙\n  ~~~text\n  1. 示例\n  ~~~\n- 丙',
    '乙',
    ['Tab'],
    '- 甲\n  - 乙\n    ~~~text\n    1. 示例\n    ~~~\n- 丙',
  )
  await trial('1. 甲\n2. 乙\n3. 丙', '乙', ['Home', 'Shift+ArrowDown', 'Backspace'], '1. 甲\n2. 丙', 'raw')
  await trial('8. 甲\n9. 乙\n10. 丙\n    - 孙', '乙', ['Tab'], '8. 甲\n   1. 乙\n9. 丙\n   - 孙')
  await trial(
    '1. 甲\n2. 乙\n   1. 子项\n   2. 末项\n3. 丙',
    '子项',
    ['Shift+Tab'],
    '1. 甲\n2. 乙\n3. 子项\n   1. 末项\n4. 丙',
  )

  const cdp = await page.context().newCDPSession(page)
  const ime = async () => {
    for (const raw of ['z', 'zheng', 'zhengwen'])
      await cdp.send('Input.imeSetComposition', {
        text: raw,
        selectionStart: raw.length,
        selectionEnd: raw.length,
      })
    await cdp.send('Input.insertText', { text: '正文' })
    await settle()
  }
  for (const mode of ['live', 'raw']) {
    await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Enter', ime], '1. 甲\n\n正文\n\n2. 乙', mode)
    await trial('1. 甲', '甲', ['Enter', 'Enter', ime], '1. 甲\n\n正文', mode)
  }
  await trial('内容', '内容', ['Control+Shift+m'], '内容\n\n$$x^2$$')
  await trial('内容', '内容', ['Control+Shift+k', '=测试'], '内容\n~~~\n测试\n~~~')

  const cancelIme = async () => {
    await cdp.send('Input.imeSetComposition', { text: 'pinyin', selectionStart: 6, selectionEnd: 6 })
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
    await settle()
  }
  for (const mode of ['live', 'raw']) {
    const table = '正文\n\n| 标题 | 标题 | 标题 |\n| --- | --- | --- |\n|  |  |  |'
    await trial('正文', '正文', ['Control+l', 'Control+b'], '**正文**', mode)
    await trial('正文', '正文', ['Control+l', 'Control+Shift+e'], '\x60正文\x60', mode)
    await trial('正文', '正文', ['Control+l', 'Alt+Shift+5'], '~~正文~~', mode)
    await trial('正文', '正文', ['Control+Shift+q'], '> 正文', mode)
    await trial('正文', '正文', ['Control+Shift+d'], '- [ ] 正文', mode)
    await trial('正文', '正文', ['Control+t'], table, mode)
    await trial('正文', '正文', ['Control+Shift+t'], table, mode)
    await trial('## 标题', '标题', ['Control+0'], '标题', mode)
    await trial('- 甲\n- 乙', '甲', ['Enter', 'Enter', ime, 'Control+z'], '- 甲\n\n- 乙', mode)
    await trial('- 甲\n- 乙', '甲', ['Enter', 'Enter', cancelIme], '- 甲\n\n- 乙', mode)
  }

  for (const sample of ['1. 外层\n   - 内层\n2. 末项', '- 外层\n  1. 内层\n- 末项']) {
    await trial(sample, '内层', ['Shift+Tab', 'Tab'], sample)
  }
  await trial('1. 外层\n\n- 分隔', '分隔', ['Tab'], '1. 外层\n\n- 分隔')
  await trial('- 甲\n1. 乙\n2. 丙', '乙', [select('乙', '丙'), 'Tab'], '- 甲\n  1. 乙\n  2. 丙')
  const middle = '- 容器\n- 服务'
  // IME can write into the still-mounted separator before the next fence.
  // Check the visible DOM independently of the saved Markdown.
  const codeTail = '\n~~~js\nconst n = 1\n~~~'
  const once = async () => {
    const root = page.locator('.paper')
    assert.equal((await root.innerText()).split('正文').length, 2)
    assert.equal(await root.locator('.codebox').count(), 1)
  }
  await trial('- 达到' + codeTail, '达到', ['Enter', 'Backspace', ime, once], '- 达到\n\n正文\n' + codeTail)
  await once()
  await trial(
    '- 达到' + codeTail,
    '达到',
    ['Enter', 'Enter', cancelIme, ime, once, 'Control+z', 'Control+y', once],
    '- 达到\n\n正文\n' + codeTail,
  )
  const exit = ['Enter', 'Backspace']
  const caret = () =>
    page.evaluate(() => {
      const r = getSelection().getRangeAt(0).getBoundingClientRect()
      return { x: r.x, y: r.y }
    })
  let outer
  const remember = async () => {
    outer = await caret()
  }
  const indented = async () => {
    const here = await caret()
    assert(here.x > outer.x + 8 && Math.abs(here.y - outer.y) < 2, JSON.stringify({ here, outer }))
  }
  const nest = '- 一级\n  - 合计\n  - 二级'
  for (const mode of ['live', 'raw']) {
    await trial(
      nest,
      '二级',
      [...exit, 'Control+[', '1', '.', 'Enter', '=文字'],
      nest + '\n\n1.\n\n文字',
      mode,
    )
    await trial(nest, '二级', [...exit, '1', 'Shift+Enter', '=换行'], nest + '\n\n  1\n  换行', mode)
  }
  const level3 = nest + '\n    - 三级'
  // A DOM range can be at the correct offset while WebView paints the
  // native caret at the containing li's left edge. Check the actual pixels.
  const paintStyle = await page.addStyleTag({
    content: '.paper.live { caret-color: magenta !important; caret-animation: manual }',
  })
  let paints = 0,
    drift = 0
  const painted =
    (marker, index = marker.length) =>
    async () => {
      await settle()
      const { x, y, h, width } = await page.evaluate(
        ({ marker, index }) => {
          const s = getSelection()
          if (!s.isCollapsed || s.anchorNode.data !== marker || s.anchorOffset !== index)
            throw Error(
              'Unexpected selection ' + JSON.stringify([s.anchorNode.data, s.anchorOffset, marker, index]),
            )
          const r = s.getRangeAt(0).cloneRange()
          r.setStart(s.anchorNode, 0)
          const b = r.getBoundingClientRect()
          return { x: b.right, y: Math.floor(b.top), h: Math.ceil(b.height), width: innerWidth }
        },
        { marker, index },
      )
      const snap = await page.screenshot({
        caret: 'initial',
        scale: 'css',
        clip: { x: 0, y, width, height: h },
      })
      const img = PNG.sync.read(snap)
      const columns = new Uint16Array(img.width)
      for (let i = 0; i < img.data.length; i += 4) {
        const [red, green, blue] = img.data.subarray(i, i + 3)
        if (Math.min(red, blue) - green > 60) columns[(i / 4) % img.width]++
      }
      const col = columns.indexOf(Math.max(...columns))
      const delta = Math.abs(col - x)
      assert.ok(
        columns[col] > h / 2 && delta < 1.6,
        JSON.stringify({ marker, index, x, y, col, pixels: columns[col], delta }),
      )
      drift = Math.max(drift, delta)
      paints++
    }
  const mix = '- 达到\n  - 打算\n  - 大飒飒\n1. 大\n   1. 大厂'
  const tail = '\n- \n' + codeTail
  await trial(
    mix + tail,
    '大厂',
    [
      ...exit,
      'Control+[',
      '-',
      painted('-'),
      'Backspace',
      '1',
      painted('1'),
      '.',
      painted('1.'),
      'ArrowLeft',
      painted('1.', 1),
      'ArrowRight',
      painted('1.'),
      'Space',
      '=编号',
    ],
    mix + '\n1. 编号' + tail,
  )
  await trial(
    level3,
    '三级',
    [
      ...exit,
      '-',
      painted('-'),
      'Shift+Tab',
      painted('-'),
      'Shift+Tab',
      painted('-'),
      'Tab',
      painted('-'),
      'Control+]',
      painted('-'),
      'Space',
      '=同级',
    ],
    level3 + '\n    - 同级',
  )
  await trial(
    '> 10. 甲\n>     - 乙',
    '乙',
    [
      ...exit,
      'Control+[',
      '1',
      '2',
      ')',
      painted('12)'),
      'Backspace',
      'Backspace',
      'Backspace',
      '+',
      painted('+'),
      'Space',
      '=顶层',
    ],
    '> 10. 甲\n>     - 乙\n> + 顶层',
  )
  await trial('- 甲', '甲', [...exit, '*', painted('*'), 'Space', ime], '- 甲\n* 正文')
  await paintStyle.evaluate((el) => el.remove())
  console.log('PASS painted list caret', { paints, drift })
  // A draft may move between a lazy <li> continuation, a paragraph,
  // and an empty row. Check the whole transition, not just the first glyph.
  let row,
    checks = 0,
    maxDrift = 0
  const geometry = () =>
    page.locator('.paper.live').evaluate((paper) => {
      const r = getSelection().getRangeAt(0)
      const box = paper.getBoundingClientRect()
      const last =
        paper.querySelector('.codebox') ??
        [...paper.querySelectorAll('li [data-run]')].find((el) => el.textContent === '下')?.closest('li') ??
        null
      return {
        y: r.getBoundingClientRect().y - box.y,
        tail: last && last.getBoundingClientRect().y - box.y,
      }
    })
  const track = async () => {
    row = await geometry()
  }
  const onRow = async () => {
    const current = await geometry()
    const dy = Math.max(Math.abs(current.y - row.y), Math.abs(current.tail - row.tail))
    maxDrift = Math.max(maxDrift, dy)
    assert(dy < 1, JSON.stringify({ count, row, current }))
    checks++
  }
  const chain = (...keys) => keys.flatMap((key) => [key, onRow])
  const mixed = mix + '\n- 撒陈先生\n  - 的撒'
  const resume = ['Enter', track, ...chain('Backspace', 'Control+[')]
  const roundtrip = chain('1', '=啊', 'Backspace', 'Backspace')
  await trial(
    mixed + '\n' + tail,
    '的撒',
    [...resume, ...roundtrip, ...chain('1', cancelIme, ime, 'Control+z', 'Control+y')],
    mixed + '\n\n1正文\n\n' + tail,
  )
  const readRow = await measure(['1正文'])
  assert(Math.abs(readRow['1正文'][1] - row.y) < 1)
  await hit('1正文')
  assert.deepEqual(await measure(['1正文']), readRow)
  await finish()
  for (const boundary of ['', '\n', '\n- 下', '\n\n- 下', '\n1. 下', '\n\n正文', codeTail, '\n' + codeTail]) {
    await trial(
      nest + boundary,
      '二级',
      [...resume, ...roundtrip, ...chain('-', '=元', 'Backspace', 'Space', '=同级')],
      nest + '\n- 同级' + boundary,
    )
  }
  for (const [before, after, prefix] of [
    [nest, '\n- 下', '  '],
    [level3, '\n- 下', '    '],
    ['> 10. 一级\n>     - 三级', '\n> 11. 下', '>     '],
  ]) {
    await trial(
      before + after,
      before.endsWith('二级') ? '二级' : '三级',
      [...exit, track, ...roundtrip, ...chain('1', '.', '=元')],
      before + '\n' + prefix.trimEnd() + '\n' + prefix + '1.元' + after,
    )
  }
  for (const prefix of ['', '  ']) {
    const end = prefix ? '\n- 下' : '\n\n- 下'
    await trial(
      nest + '\n\n' + prefix + '1啊' + end,
      '1啊',
      [track, ...chain('Backspace', 'Backspace', '1', '=新')],
      nest + '\n\n' + prefix + '1新' + end,
    )
  }
  await trial(
    nest,
    '二级',
    [...resume, ...chain('1', '=啊'), 'Enter', track, ...chain('=新')],
    nest + '\n\n1啊\n新',
  )
  await trial('- 上\n\n正文', '正文', ['Enter', 'Enter', '=末尾'], '- 上\n\n正文\n\n末尾')
  await trial('- 上\n\n正文\n续文', '正文', ['Enter', '=补'], '- 上\n\n正文\n补\n续文')
  await trial('- 上\n\n正文\n- 下', '正文', ['Enter', '=补'], '- 上\n\n正文\n补\n- 下')
  for (const mode of ['live', 'raw']) {
    const cycle = ['1', '=啊', 'Backspace', 'Backspace']
    await trial(
      nest + '\n- 下',
      '二级',
      [...exit, 'Control+[', ...cycle, ...cycle, '1', '.', 'Space', '=新'],
      nest + '\n1. 新\n- 下',
      mode,
    )
  }
  for (const suffix of ['\n\n- 下', '\n\n1. 下', '\n\n- 下\n  - 子项', '\n' + codeTail]) {
    await trial(
      mixed + '\n\n1啊' + suffix,
      '1啊',
      [
        'Enter',
        track,
        ...chain('=新', 'Backspace', ime, 'Control+z', 'Control+y'),
        'Enter',
        track,
        ...chain('=三', 'Backspace', '=三'),
      ],
      mixed + '\n\n1啊\n正文\n三' + suffix,
    )
  }
  console.log('PASS list exit geometry', { checks, maxDrift })
  let beforeDigit
  const markColumn = async () => {
    beforeDigit = await caret()
  }
  const sameColumn = async () => {
    const now = await caret()
    assert.ok(
      Math.abs(now.x - beforeDigit.x) < 1.5 && Math.abs(now.y - beforeDigit.y) < 1.5,
      JSON.stringify({ beforeDigit, now }),
    )
  }
  const numberStays = async () => {
    const char = (await measure(['1']))['1']
    const box = await page.locator('.paper').boundingBox()
    const now = await caret()
    assert.ok(
      Math.abs(char[0] + box.x - beforeDigit.x) < 1.5 && Math.abs(now.y - beforeDigit.y) < 1.5,
      JSON.stringify({ beforeDigit, now, char, box }),
    )
  }
  for (const key of ['Control+[', 'Control+Shift+[', 'Shift+Tab', 'Backspace']) {
    await trial(
      nest,
      '二级',
      [...exit, key, markColumn, '1', numberStays, '.', 'Space', '=编号'],
      nest + '\n1. 编号',
    )
  }
  await trial(
    nest,
    '二级',
    ['Enter', 'Control+[', 'Backspace', markColumn, '1', numberStays, '0', '=元'],
    nest + '\n\n10元',
  )
  await trial(nest, '二级', [...exit, ime], nest + '\n\n  正文')
  await trial(nest, '二级', [...exit, 'Control+Shift+d', '=任务'], nest + '\n  - [ ] 任务')
  await trial(nest, '二级', [...exit, 'Control+[', 'Control+z', '=续写'], nest + '\n\n  续写')
  await trial(
    level3,
    '三级',
    [...exit, markColumn, 'Shift+Tab', 'Shift+Tab', 'Tab', 'Control+]', sameColumn, '-', 'Space', '=同级'],
    level3 + '\n    - 同级',
  )
  await trial(
    level3,
    '三级',
    [...exit, 'Backspace', 'Backspace', '1', '.', 'Space', '=编号'],
    level3 + '\n1. 编号',
  )
  await trial(
    '10. 一级\n    - 二级',
    '二级',
    [...exit, 'Control+[', 'Tab', '-', 'Space', '=原层'],
    '10. 一级\n    - 二级\n    - 原层',
  )
  await trial(
    '> 1. 一级\n>    - 二级',
    '二级',
    [...exit, 'Control+[', '-', 'Space', '=顶层'],
    '> 1. 一级\n>    - 二级\n> - 顶层',
  )
  for (const op of ['Control+[', 'Shift+Tab', 'Backspace'])
    await trial(nest, '二级', [...exit, op, '1', '.', 'Space', '=编号'], nest + '\n1. 编号', 'raw')
  const pending = async () => {
    assert.equal(await page.locator('.paper h2,.paper .mdLine').count(), 0)
    assert.equal(await page.locator('.paper li').count(), 2)
    assert.equal(await page.evaluate(() => getSelection().anchorNode.textContent), '-')
  }
  await trial(
    middle,
    '容器',
    [...exit, remember, 'Tab', indented, '-', pending, 'Space', '=子项'],
    '- 容器\n  - 子项\n- 服务',
  )
  await trial(
    middle,
    '容器',
    [...exit, '-', pending, remember, 'Tab', indented, 'Space', '=子项'],
    '- 容器\n  - 子项\n- 服务',
  )
  await trial(
    middle,
    '容器',
    [...exit, 'Control+]', '-', 'Shift+Tab', 'Space', '=同级'],
    '- 容器\n- 同级\n- 服务',
  )
  await trial(
    middle,
    '容器',
    ['Enter', 'Tab', 'Backspace', '-', 'Space', '=子项'],
    '- 容器\n  - 子项\n- 服务',
  )
  await trial('> - 甲\n> - 乙', '甲', [...exit, 'Tab', '-', 'Space', '=丙'], '> - 甲\n>   - 丙\n> - 乙')
  await trial(
    '- 甲\n  - 子\n- 乙',
    '子',
    [...exit, 'Tab', '-', 'Space', '=丙'],
    '- 甲\n  - 子\n    - 丙\n- 乙',
  )
  await trial('10. 甲', '甲', [...exit, 'Control+]', '-', 'Space', '=末项'], '10. 甲\n    - 末项')
  await trial(middle, '容器', [...exit, 'Tab', '-', 'Space', '=子项'], '- 容器\n  - 子项\n- 服务', 'raw')
  await trial(middle, '容器', ['Enter', pastePictures(), checkPhotos], '- 容器\n- ' + image + '\n- 服务')
  await checkPhotos()
  await trial(
    '1. 甲\n2. 乙',
    '甲',
    ['Enter', 'Tab', pastePictures(2), () => checkPhotos(2)],
    '1. 甲\n   1. ' + image + '\n      ' + image + '\n2. 乙',
  )
  await checkPhotos(2)
  await trial('- [x] 甲', '甲', ['Enter', pastePictures(), checkPhotos], '- [x] 甲\n- [ ] ' + image)
  await checkPhotos()
  await trial(middle, '容器', ['Enter', pastePictures(), 'Control+z'], '- 容器\n- \n- 服务')
  await trial(middle, '容器', ['Enter', pastePictures()], '- 容器\n- ' + image + '\n- 服务', 'raw')
  await checkPhotos()
  await page.setViewportSize({ width: 760, height: 660 })
  const beside = async () => {
    const here = await caret()
    const picture = await page.locator('.photo').boundingBox()
    assert(
      Math.abs(here.x - picture.x) < 2 && here.y >= picture.y && here.y < picture.y + 30,
      JSON.stringify({ here, picture }),
    )
  }
  await trial(
    '开头\n\n' + image,
    '开头',
    ['ArrowDown', 'ArrowDown', 'Home', '-', beside, 'Space', checkPhotos],
    '开头\n\n- ' + image,
  )
  await checkPhotos()
  await page.setViewportSize({ width: 1530, height: 900 })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await click('设置中心')
  await click('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await trial(nest, '二级', [...exit, 'Control+[', '1', '.', 'Space', '=编号'], nest + '\n1. 编号', 'compare')
  await trial('+ 起点\n  续段', '续段', ['Enter', '=另一项'], '+ 起点\n  续段\n+ 另一项', 'compare')
  await trial(
    '> 段末\n> 1. 甲',
    '段末',
    ['Enter', 'Enter', '=续行'],
    '> 段末\n> \n> 续行\n> 1. 甲',
    'compare',
  )
  await trial(hierarchy, '乙', ['Tab'], nested, 'compare')
  await trial(
    middle,
    '容器',
    [...exit, 'Control+]', '-', 'Space', pastePictures()],
    '- 容器\n  - ' + image + '\n- 服务',
    'compare',
  )
  await checkPhotos()
  await trial(nested, '乙', ['Shift+Tab'], hierarchy, 'compare')
  await trial('1. 甲\n2. 乙', '甲', ['Enter', 'Enter', ime], '1. 甲\n\n正文\n\n2. 乙', 'compare')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
