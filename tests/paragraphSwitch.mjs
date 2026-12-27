import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'paragraph-'))
const file = path.join(dir, '河岸.md')
const first = '沿岸走过石桥，向北出发'
const second = '斜阳下有风筝和燕子'
const raw = [
  '## 春日',
  first,
  second,
  '[ ] 记录路线',
  '前方有  两个空格',
  '遇到\t制表',
  '边界 &amp; 码',
  '末尾 &amp;',
  '双字 &fjlig;',
  '反斜杠 \\* 与 \x60代码\x60',
  '山海 **并肩** [汇合](#终点)',
  '相遇\n换行',
  '~~划线~~',
  '🧭 𠮷 e\u0301 和 < 3 > 2 & a "b"',
  '   有缩进',
  '海岸线  ',
  '继续走\n',
  '## 终点',
  '就到车站了。',
].join('\n\n')
const extra = Array.from({ length: 800 }, (_, i) => {
  if (i === 205) return '[桥]: /trip'
  if (i === 310) return '***'
  if (i === 590) return '沿山的小径，\\* &amp; '.repeat(40)
  return '第' + i + '站，沿街的小路，绕着河岸一路向北，抵达码头。'
}).join('\n\n')
const source = raw + '\n\n' + extra + '\n'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(source))
const { page, quit, shot, errors } = await launch([file], path.basename(dir) + '/data')
const read = page.locator('.paper.read'),
  live = page.locator('.paper.live')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const press = (k) => page.keyboard.press(k)
const issues = []
async function save(expected, label) {
  await press('Control+s')
  await page.locator('.filename[data-save-state="saved"]').waitFor()
  const disk = fs.readFileSync(file)
  assert(
    disk.equals(bytes(expected)),
    label + ' changed bytes ' + JSON.stringify(disk.toString('utf8').slice(0, 90)),
  )
}
async function undo() {
  await press('Control+z')
  await save(source, 'undo')
}
const select = (offset) =>
  live
    .locator('p')
    .first()
    .evaluate((p, at) => {
      p.closest('.paper').focus({ preventScroll: true })
      getSelection().collapse(document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode(), at)
    }, offset)
async function selectAcross(root) {
  await root.evaluate((paper) => {
    const t = (p) => document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
    const [a, b] = paper.querySelectorAll('p')
    getSelection().setBaseAndExtent(t(b), 5, t(a), 2)
  })
}
async function copy(root, raw) {
  await root.evaluate((paper, raw) => {
    window.packet = null
    paper.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'c',
        code: 'KeyC',
        ctrlKey: true,
        shiftKey: raw,
        bubbles: true,
        cancelable: true,
      }),
    )
  }, raw)
  await page.waitForFunction(() => window.packet)
  const { text, html } = await page.evaluate(() => window.packet)
  if (html) assert(!html.includes('\u200b') && !html.includes('data-run'))
  return text
}
const rect = (el, offset) =>
  el.evaluate((p, offset) => {
    const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
    const r = document.createRange()
    r.setStart(node, offset)
    r.setEnd(node, offset + 1)
    const box = r.getBoundingClientRect()
    return { x: box.x + 1, y: box.y + box.height / 2, top: box.top }
  }, offset)
const caret = () =>
  page.evaluate(() => {
    const r = getSelection().getRangeAt(0)
    const box = r.getBoundingClientRect()
    return {
      height: box.height,
      top: box.top,
      col: r.startOffset,
      blank: !!r.startContainer.parentElement.closest('[data-blank]'),
      node: r.startContainer.textContent,
    }
  })
async function checkLayout(label) {
  await frame()
  const state = await page.locator('.paper').evaluate((paper) => {
    const view = paper.closest('.scroll')
    const before = [view.scrollHeight, view.scrollTop]
    const css = document.createElement('style')
    css.textContent = '.paperGroup { content-visibility: visible !important }'
    document.head.append(css)
    const after = [view.scrollHeight, view.scrollTop]
    css.remove()
    return { before, after }
  })
  assert(
    state.before.every((n, i) => Math.abs(n - state.after[i]) < 2),
    label + ' ' + JSON.stringify(state),
  )
}
// Scroll directly to a faraway paragraph and click before the next frame.
async function jump(i, edit) {
  const row = page
    .locator('.paper p')
    .filter({ hasText: '第' + i + '站，' })
    .first()
  const pt = await rect(row, 3)
  const y = await row.evaluate((p, y) => {
    const sc = p.closest('.scroll')
    const middle = sc.getBoundingClientRect().top + sc.clientHeight / 2
    sc.scrollTop += y - middle
    return middle
  }, pt.y)
  if (edit) await page.mouse.click(pt.x, y)
  else await page.mouse.dblclick(pt.x, y)
  await live.waitFor()
  const where = await caret()
  assert.equal(where.node, '第' + i + '站，沿街的小路，绕着河岸一路向北，抵达码头。')
  assert.equal(where.col, 3)
}
async function checkContent() {
  const x = await page.evaluate(() =>
    [...document.querySelectorAll('.paper.read p')].slice(0, 13).map((p) => p.innerText),
  )
  for (const s of [
    '前方有  两个空格',
    '遇到\t制表',
    '边界 & 码',
    '反斜杠 * 与 代码',
    '山海 并肩 汇合',
    '划线',
    '🧭 𠮷 e\u0301 和 < 3 > 2 & a "b"',
  ])
    assert(x.includes(s), JSON.stringify(x))
  assert(!(await read.evaluate((root) => root.textContent.includes('\u200b'))))
}
try {
  page.setDefaultTimeout(3600)
  await read.locator('p').first().waitFor()
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'copy') return send(m)
      window.packet = m
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
    }
  })
  await checkContent()
  const text = first.slice(2) + '\n\n' + second.slice(0, 5)
  await selectAcross(read)
  for (const raw of [false, true]) assert.equal(await copy(read, raw), text, 'reading')
  // A selection may cover either letter of the same decoded reference.
  for (const [label, from, to, expected] of [
    ['末尾 &', 4, 3, '&amp;'],
    ['双字 fj', 3, 4, '&fjlig;'],
    ['双字 fj', 5, 4, '&fjlig;'],
  ]) {
    await read.getByText(label, { exact: true }).evaluate(
      (p, [a, b]) => {
        const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
        getSelection().setBaseAndExtent(node, a, node, b)
      },
      [from, to],
    )
    assert.equal(await copy(read, false), label.slice(Math.min(from, to), Math.max(from, to)))
    assert.equal(await copy(read, true), expected)
  }
  await page.evaluate(() => getSelection().removeAllRanges())
  await frame()
  const where = await rect(read.locator('p').first(), 5)
  await page.mouse.dblclick(where.x, where.y)
  await live.waitFor()
  await frame()
  const at = await caret()
  assert.equal(at.col, 5)
  assert(Math.abs(at.top - where.top) < 3)
  await selectAcross(live)
  for (const raw of [false, true]) assert.equal(await copy(live, raw), text, 'editing')
  const task = live.locator('p').filter({ hasText: '记录路线' })
  await task.locator('input').click()
  await save(source.replace('[ ] 记录', '[x] 记录'), 'check task')
  await undo()
  await task.evaluate((p) => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const n = walker.currentNode
      if (n.data.includes('记录路线')) {
        p.closest('.paper').focus({ preventScroll: true })
        getSelection().collapse(n, n.data.indexOf('路线'))
        return
      }
    }
    throw Error('no task label')
  })
  await page.keyboard.insertText('新')
  await save(source.replace('记录路线', '记录新路线'), 'after checkbox')
  await undo()
  await select(first.length)
  await press('ArrowRight')
  const empty = await caret()
  assert(empty.blank && empty.height > 5 && empty.top > at.top)
  await press('ArrowDown')
  assert.equal((await caret()).node, second)
  await press('ArrowUp')
  assert((await caret()).blank)
  await page.keyboard.insertText('涟漪')
  await save(source.replace(first + '\n', first + '\n涟漪'), 'on blank')
  await undo()
  await press('Control+e')
  await read.waitFor()
  await checkContent()
  await read.locator('p').first().locator('..').locator('[data-blank]').dblclick()
  await live.waitFor()
  assert((await caret()).blank)
  await page.keyboard.insertText('小船')
  await save(source.replace(first + '\n', first + '\n小船'), 'click blank')
  await undo()
  for (const word of ['畅', '  ', ' *波* ', '&amp;', '\t', '🍃']) {
    await select(first.length)
    await page.keyboard.insertText(word)
    await save(source.replace(first, first + word), 'append ' + word)
    await undo()
  }
  await select(3)
  await page.keyboard.insertText('转')
  const point = await rect(live.locator('p').nth(1), 2)
  await page.mouse.click(point.x, point.y)
  await page.keyboard.insertText('弯')
  await save(source.replace('沿岸走', '沿岸走转').replace('斜阳', '斜阳弯'), 'direct click')
  await press('Control+z')
  await undo()
  await press('Control+e')
  await read.waitFor()
  await frame()
  await checkContent()
  const n = read.locator('p').filter({ hasText: '第473站，' }).first()
  await n.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await frame()
  await page.evaluate(() => {
    const nodes = document.querySelectorAll('.paper.read p')
    window.originalNodes = [nodes[150].firstChild, nodes[420].firstChild, nodes[650].firstChild]
  })
  const pt = await rect(n, 3)
  await page.mouse.dblclick(pt.x, pt.y)
  await live.waitFor()
  await frame()
  const landed = await caret()
  assert(Math.abs(landed.top - pt.top) < 3)
  assert.equal(landed.col, 3)
  if (process.argv.includes('--shots')) await shot('switch-retained')
  if (!(await live.evaluate((el) => window.originalNodes.every((n) => el.contains(n)))))
    issues.push('edit rebuilt unrelated paragraphs')
  await press('Control+e')
  await read.waitFor()
  if (!(await read.evaluate((el) => window.originalNodes.every((n) => el.contains(n)))))
    issues.push('reading rebuilt unrelated paragraphs')
  await checkLayout('read')
  await jump(103, false)
  await checkLayout('live')
  await jump(698, true)
  await page.keyboard.insertText('湾')
  await save(source.replace('第698站', '第69湾8站'), 'after jump')
  await undo()
  await page.setViewportSize({ width: 806, height: 678 })
  await checkLayout('narrow')
  for (const tail of [true, false]) {
    await press(tail ? 'Control+End' : 'Control+Home')
    await page.keyboard.insertText('桥头')
    await save(tail ? source + '桥头' : source.replace('## 春日', '## 桥头春日'), 'document edge')
    await undo()
  }
  await press('Control+a')
  await page.keyboard.insertText('全程')
  await save('全程', 'select all')
  await undo()
  await press('Control+e')
  await read.waitFor()
  await checkLayout('restored')
  // Make the switch in the same frame as a document-wide reflow. Waiting
  // between the actions would give skipped paragraphs time to catch up.
  const words = '沿街的小路'
  const longer = '沿街的小路穿过一片茂密的树林，'.repeat(6)
  await press('Control+e')
  await live.waitFor()
  await press('Control+h')
  await page.getByRole('textbox', { name: '查找当前文档' }).fill(words)
  await page.getByRole('textbox', { name: '替换为' }).fill(longer)
  await page
    .getByRole('button', { name: '全部替换', exact: true })
    .first()
    .evaluate((button) => {
      const paper = document.querySelector('.paper.live')
      const watch = new MutationObserver(() => {
        if (!paper.textContent.includes('茂密')) return
        watch.disconnect()
        for (const key of ['Escape', 'e'])
          document.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              code: key === 'e' ? 'KeyE' : key,
              ctrlKey: key === 'e',
              bubbles: true,
              cancelable: true,
            }),
          )
      })
      watch.observe(paper, { childList: true, subtree: true })
      button.click()
    })
  await read.waitFor()
  await checkLayout('immediate return after replace all')
  await press('Control+e')
  await live.waitFor()
  await save(source.replaceAll(words, longer), 'replace all')
  await undo()
  await checkLayout('undo replace all')
  assert(fs.readFileSync(file).equals(bytes(source)))
  assert.deepEqual(errors, [])
  console.log('PASS whitespace and entities, copy, blank line position, precise insert and undo')
  assert.deepEqual(issues, [])
  console.log('PASS ordinary paragraphs keep text nodes across both switches')
} finally {
  await quit()
}
