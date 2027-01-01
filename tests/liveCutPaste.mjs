import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'live-cut-paste-'))
const file = path.join(dir, 'Redis笔记.md')

const head1 = '### Redis支持哪些数据类型？\n\n> 常见类型包括 String、Hash、List、Set、ZSet。\n\n'
const targetSection = [
  '### Redis的持久化机制有哪些，RDB和AOF的优缺点',
  '',
  '> Redis提供两种持久化机制：',
  '>',
  '> - RDB（快照）：在指定时间间隔内将内存数据生成快照保存到磁盘。',
  '>   - 优点：文件紧凑，适合备份和灾难恢复。',
  '>   - 缺点：可能丢失最后一次快照后的数据。',
  '> - AOF（追加文件）：记录每个写操作命令到日志文件。',
  '>   - 优点：数据安全性高，文件可读。',
  '>   - 缺点：文件体积大，恢复速度慢。',
  '> - 混合持久化（Redis 4.0+）：结合RDB和AOF。',
  '>',
  '> 我进一步问一下，恢复时哪个更快?',
  '>',
  '> 1. Redis重启恢复数据时，RDB的恢复速度通常比AOF快得多',
  '> 2. RDB文件是Redis在某个时间点生成的二进制数据快照。',
  '> 3. 相比之下，AOF文件记录的是所有写操作的命令日志，自然要慢得多',
].join('\n')
const tail = '\n\n### Redis的过期删除策略？\n\n> 惰性删除与定期删除相结合。'
const original = head1 + targetSection + tail

fs.writeFileSync(file, original)

const { page, errors, quit } = await launch([file], path.basename(dir) + '/data')
const live = page.locator('.paper.live')
const key = (k) => page.keyboard.press(k)
const saved = async () => {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  return fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
}
const frame = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

const selectBetween = async (startText, startOffset, endText, endOffset, includePrefix = false) => {
  await live.evaluate(
    (rootEl, [startText, startOffset, endText, endOffset, includePrefix]) => {
      const findText = (needle) => {
        const w = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
        while (w.nextNode()) {
          const n = w.currentNode
          if (!includePrefix && n.parentElement?.closest('[data-ui]')) continue
          if (n.data.includes(needle)) return n
        }
        return null
      }
      const a = findText(startText)
      const b = findText(endText)
      if (!a || !b) throw new Error('Text node not found: ' + startText + ' / ' + endText)
      const ai = a.data.indexOf(startText) + startOffset
      const bi = b.data.indexOf(endText) + endOffset
      getSelection().setBaseAndExtent(a, ai, b, bi)
    },
    [startText, startOffset, endText, endOffset, includePrefix],
  )
  await frame()
}

const pasteHtml = async (html, plain = '') => {
  await page.evaluate(
    ([html, plain]) => {
      const dt = new DataTransfer()
      dt.setData('text/html', html)
      dt.setData('text/plain', plain)
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
    },
    [html, plain],
  )
  await page.waitForTimeout(180)
}

const pasteFromClip = async () => {
  await page.evaluate(() => {
    const clip = window.mockClip || { html: '', text: '' }
    const dt = new DataTransfer()
    if (clip.html) dt.setData('text/html', clip.html)
    if (clip.text) dt.setData('text/plain', clip.text)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  })
  await page.waitForTimeout(180)
}

const resetTo = async (text) => {
  await key('Control+a')
  await page.evaluate((t) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', t)
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  }, text)
  await page.waitForTimeout(160)
  await saved()
}

const failures = []
const run = async (name, fn) => {
  try {
    await fn()
    console.log('PASS', name)
  } catch (err) {
    failures.push([name, err.message])
    console.log('FAIL', name, '—', err.message.split('\n')[0])
  }
}

try {
  await page.waitForSelector('.paper.read')
  // Mock clipboard copy/pasteFiles in memory without touching the system clipboard.
  await page.evaluate(() => {
    window.mockClip = null
    window.mockClipRecent = 0
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op === 'copy') {
        window.mockClip = {
          doc: m.doc,
          markup: m.markup || '',
          html: m.html || '',
          text: m.text || '',
          images: m.images || [],
        }
        window.mockClipRecent = (m.images || []).length
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
        return
      }
      if (m.op === 'pasteFiles') {
        const clip = window.mockClip
        const hasMarkup =
          clip && clip.markup && (clip.doc === m.doc || window.mockClipRecent === 0)
        chrome.webview.dispatchEvent(
          new MessageEvent('message', {
            data: { id: m.id, result: { markup: hasMarkup ? clip.markup : '', paths: [] } },
          }),
        )
        return
      }
      return send(m)
    }
  })

  await key('Control+e')
  await live.waitFor()

  // Case 1: User's exact drag from visible 'R' of heading to end of '自然要慢得多' (without .headingPrefix).
  await run('case1-heading-blockquote-cut-paste-without-prefix', async () => {
    await page.evaluate(() => (window.mockClip = null))
    await selectBetween('Redis的持久化机制有哪些', 0, '自然要慢得多', '自然要慢得多'.length, false)
    await key('Control+x')
    await page.waitForTimeout(160)
    const afterCut = await saved()
    assert.ok(!afterCut.includes('### Redis的持久化'), 'heading text should be cut')
    assert.ok(!/###\s*\n/.test(afterCut) && !afterCut.endsWith('### '), 'no orphan ### prefix after cut: ' + JSON.stringify(afterCut.slice(head1.length - 10, head1.length + 30)))
    assert.equal(afterCut, head1 + tail, 'cut removes exact heading + blockquote without leaving prefix or eating surrounding blank lines')
    await key('Control+z')
    await frame()
    assert.equal(await saved(), original, 'undo restores exact original')

    // Now cut again and paste at top blank line above head1.
    await selectBetween('Redis的持久化机制有哪些', 0, '自然要慢得多', '自然要慢得多'.length, false)
    await key('Control+x')
    await page.waitForTimeout(160)
    const clip = await page.evaluate(() => window.mockClip)
    assert.ok(clip, 'Ctrl+X must route through JunMD copy handler (not raw native cut)')
    assert.ok(!clip.html.includes('headingPrefix') && !clip.html.includes('data-ui'), 'clipboard HTML must not leak data-ui/headingPrefix')
    await key('Control+Home')
    await key('Enter')
    await key('ArrowUp')
    await pasteFromClip()
    const afterPaste = await saved()
    assert.ok(!afterPaste.includes('\\###'), 'no double-escaped \\###: ' + JSON.stringify(afterPaste.slice(0, 60)))
    assert.ok(!afterPaste.includes('\u200b'), 'no leaked zero-width space')
    assert.ok(afterPaste.includes(targetSection), 'pasted section matches original bit-for-bit: ' + JSON.stringify(afterPaste.slice(0, 120)))
    assert.equal(clip.markup, targetSection, 'lossless markup matches original section bit-for-bit')
  })

  // Case 2: Manual selection including .headingPrefix '### ' + heading + blockquote (2nd heading).
  await run('case2-heading-blockquote-cut-paste-with-prefix', async () => {
    await resetTo(original)
    await page.evaluate(() => (window.mockClip = null))
    await live.evaluate((rootEl) => {
      const headings = [...rootEl.querySelectorAll('h3')]
      const h = headings[1]
      const prefix = h.querySelector('.headingPrefix').firstChild
      const w = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
      let endNode = null
      while (w.nextNode()) {
        if (w.currentNode.data.includes('自然要慢得多')) {
          endNode = w.currentNode
          break
        }
      }
      getSelection().setBaseAndExtent(prefix, 0, endNode, endNode.data.indexOf('自然要慢得多') + '自然要慢得多'.length)
    })
    await frame()
    await key('Control+x')
    await page.waitForTimeout(160)
    const clip = await page.evaluate(() => window.mockClip)
    assert.ok(clip, 'Ctrl+X with prefix must route through JunMD copy handler')
    assert.ok(!clip.html.includes('### ') && !clip.html.includes('data-ui'), 'clipboard HTML must strip headingPrefix and data-ui')
    assert.ok(clip.markup.startsWith('### Redis的持久化'), 'markup must start with ### Redis..., got: ' + JSON.stringify(clip.markup.slice(0, 40)))
    await key('Control+Home')
    await pasteFromClip()
    const afterPaste = await saved()
    assert.ok(!afterPaste.includes('\\###'), 'no double-escaped \\###')
    assert.ok(!afterPaste.includes('\u200b'), 'no leaked zero-width space')
    assert.ok(afterPaste.includes(targetSection), 'pasted section matches original')
  })

  // Case 3: Whole multi-line blockquote and whole multi-item list cut/paste.
  await run('case3-whole-blockquote-and-list-cut-paste', async () => {
    const sample = '前文\n\n> 第一行\n> 第二行\n\n- 项一\n- 项二\n\n后文'
    await resetTo(sample)
    await selectBetween('第一行', 0, '第二行', '第二行'.length, false)
    await key('Control+x')
    await page.waitForTimeout(160)
    const afterQuoteCut = await saved()
    assert.ok(!afterQuoteCut.includes('> '), 'no orphan > after cutting whole blockquote: ' + JSON.stringify(afterQuoteCut))
    const quoteClip = await page.evaluate(() => window.mockClip)
    assert.equal(quoteClip.markup, '> 第一行\n> 第二行', 'lossless blockquote markup captured')
    await key('Control+End')
    await key('Enter')
    await pasteHtml('', quoteClip.markup)
    assert.ok((await saved()).includes('> 第一行\n> 第二行'), 'restores exact blockquote')

    await resetTo(sample)
    await selectBetween('项一', 0, '项二', '项二'.length, false)
    await key('Control+x')
    await page.waitForTimeout(160)
    const afterListCut = await saved()
    assert.ok(!afterListCut.includes('- '), 'no orphan - after cutting whole list: ' + JSON.stringify(afterListCut))
    const listClip = await page.evaluate(() => window.mockClip)
    assert.equal(listClip.markup, '- 项一\n- 项二', 'lossless list markup captured')
    await key('Control+End')
    await key('Enter')
    await pasteHtml('', listClip.markup)
    assert.ok((await saved()).includes('- 项一\n- 项二'), 'restores exact list')
  })

  // Case 4: Inline safety (single-line heading, mid-blockquote, cross-inline-format).
  await run('case4-inline-safety', async () => {
    await resetTo('### 标题\n\n> 甲乙丙\n> 丁戊己\n\n**加粗** 后文')
    await selectBetween('标题', 0, '标题', 2, false)
    await page.keyboard.insertText('新标题')
    await frame()
    assert.ok((await saved()).startsWith('### 新标题\n'), 'single-line heading preserved')
    await key('Control+z')
    await frame()
    await selectBetween('标题', 0, '标题', 2, false)
    await key('Control+b')
    await frame()
    assert.ok((await saved()).startsWith('### **标题**\n'), 'bold inside heading preserved')

    await resetTo('> 甲乙丙\n> 丁戊己')
    await selectBetween('甲乙丙', 0, '丁戊己', 1, false)
    await key('Backspace')
    await frame()
    assert.equal(await saved(), '> 戊己', 'partial blockquote delete keeps > ')

    await resetTo('**加粗** 后文')
    await page.evaluate(() => (window.mockClip = null))
    await selectBetween('加粗', 0, '后文', 2, false)
    await key('Control+x')
    await page.waitForTimeout(160)
    assert.equal(await saved(), '', 'no stray ** left after cross-inline cut')
    await pasteFromClip()
    assert.equal(await saved(), '**加粗** 后文', 'pasted cross-inline selection restores **加粗** 后文')
  })

  // Case 5: External web/ChatGPT HTML paste with <li><p>, <blockquote>, and <p><br></p> spacers.
  await run('case5-external-web-html-paste', async () => {
    await resetTo('')
    await page.evaluate(() => (window.mockClip = null))
    const webHtml =
      '<h3>Redis的持久化</h3><blockquote><p>Redis提供两种持久化机制：</p><ul><li><p>RDB（快照）</p><ul><li><p>优点</p></li><li><p>缺点</p></li></ul></li><li><p>AOF</p></li></ul><p>我进一步问一下</p><ol><li><p>第一条</p></li><li><p>第二条</p></li></ol></blockquote><p><br></p><p>尾段</p>'
    await pasteHtml(webHtml, 'Redis的持久化')
    const out = await saved()
    assert.ok(!out.includes('\\###'), 'no double-escaped \\###')
    assert.ok(!out.includes('\u200b'), 'no zero-width space')
    assert.ok(!/\n>\s*\n\s*\n/.test(out) && !/\n>\s*$/.test(out), 'no trailing empty >: ' + JSON.stringify(out))
    assert.ok(!out.includes('\n\n\n'), 'no triple blank lines: ' + JSON.stringify(out))
    assert.ok(!/>\n>\n>/.test(out), 'no doubled blockquote blank lines: ' + JSON.stringify(out))
    assert.ok(
      out.includes('> - RDB（快照）\n>   - 优点\n>   - 缺点\n> - AOF'),
      'tight nested unordered list: ' + JSON.stringify(out),
    )
    assert.ok(out.includes('> 1. 第一条\n> 2. 第二条'), 'tight ordered list: ' + JSON.stringify(out))
  })

  assert.deepEqual(errors, [], 'no runtime errors')
  assert.deepEqual(failures, [], 'all cases should pass')
  console.log('PASS all liveCutPaste cases')
} finally {
  await quit()
}
