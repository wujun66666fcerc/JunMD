import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { readCheckpoint, waitForWorkspace } from './fileLock.mjs'

function makeRichDoc(label, count) {
  const parts = ['# ' + label + '\n\n## 起点\n\n开头说明，用来核对冷启动、编辑、分栏与增量保存。']
  for (let i = 0; i < count; i++) {
    if (i % 40 === 0) parts.push('## 章节' + i)
    const accent =
      i % 5 === 0
        ? '包含**重点**、*观察*与 `v' + (i % 10) + '`。'
        : i % 5 === 2
          ? '参见[起点](#起点)了解背景。'
          : '记录每日水位变化与天气状况。'
    parts.push('第' + i + '条，沿河的石板小路穿过静谧的竹林与老桥，' + accent + ' ' + label + '。')
    if (i % 15 === 3) {
      parts.push('> 引用' + i + '：保持原始记录与现场测量值一致。')
    }
    if (i % 20 === 7) {
      parts.push('~~~js\nfunction step' + i + '(v) {\n  return v + ' + (i % 9) + '\n}\n~~~')
    }
    if (i % 35 === 11) {
      parts.push('| 指标 | 数值 |\n| --- | --- |\n| 编号 | ' + i + ' |')
    }
  }
  return parts.join('\n\n') + '\n'
}

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
  return { count: sorted.length, p50: pick(0.5), p95: pick(0.95), max: sorted.at(-1) ?? 0 }
}

const dir = fs.mkdtempSync(path.join(root, 'extreme-'))
const profile = path.join(dir, 'profile')
const statePath = path.join(profile, 'workspace.json')
fs.mkdirSync(profile)

const docAPath = path.join(dir, '长文甲.md')
const docBPath = path.join(dir, '长文乙.md')
const bodyA = makeRichDoc('甲卷', 9800)
const bodyB = makeRichDoc('乙卷', 9800)
assert(bodyA.length >= 480000, 'Doc A too short: ' + bodyA.length)
assert(bodyB.length >= 480000, 'Doc B too short: ' + bodyB.length)

const toBytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
const origBytesA = toBytes(bodyA)
fs.writeFileSync(docAPath, origBytesA)
fs.writeFileSync(docBPath, toBytes(bodyB))

const notes = Array.from({ length: 20 }, (_, i) => {
  const quote = '第' + (i * 400 + 2) + '条'
  const at = bodyA.indexOf(quote)
  assert(at >= 0, 'Missing quote ' + quote)
  return {
    id: 'n' + i,
    quote,
    at,
    before: '',
    after: '',
    tags: [],
    kind: 'highlight',
    color: '#ffcf46',
    memo: '批注示例 ' + i,
  }
})
fs.writeFileSync(
  statePath,
  JSON.stringify({
    version: 1,
    started: true,
    records: {
      docA: { id: 'docA', path: docAPath, name: '长文甲.md', notes, tags: [], assets: [] },
      docB: { id: 'docB', path: docBPath, name: '长文乙.md', notes: [], tags: [], assets: [] },
    },
  }),
)

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end('<title>参考页</title><h1>本地参考页面</h1><p>用于高负载四分区测试。</p>')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + server.address().port

console.log('fixture', JSON.stringify({ charsA: bodyA.length, charsB: bodyB.length, notes: notes.length }))

const coldStart = performance.now()
const app = await launch([docAPath], path.relative(root, profile))
const { page, quit, errors, delay } = app
const read = page.locator('.paper.read')
const live = page.locator('.paper.live')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const saveAndCheck = async (expected, label) => {
  await page.keyboard.press('Control+s')
  await page.locator('[data-save-state="saved"]').first().waitFor()
  const disk = fs.readFileSync(docAPath)
  assert(disk.equals(toBytes(expected)), label + ' disk bytes mismatch')
}

try {
  // 1. Cold startup directly into 500k-char Doc A
  await read.locator('p').first().waitFor()
  const coldMs = Math.round(performance.now() - coldStart)
  const blockCount = await page.locator('.paperBlock').count()
  console.log('coldOpen', JSON.stringify({ ms: coldMs, blocks: blockCount }))
  assert(blockCount >= 7000, 'Expected >= 7000 blocks, got ' + blockCount)
  await page.setViewportSize({ width: 1680, height: 900 })
  await frame()

  // 2. Enter / exit live mode at middle of 500k-char Doc A with caret verification
  const midTarget = read.locator('p').filter({ hasText: '第4901条，' }).first()
  const clickPt = await midTarget.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    const r = document.createRange()
    r.setStart(node, 4)
    r.setEnd(node, 5)
    const box = r.getBoundingClientRect()
    return { x: box.x + 1, y: box.y + box.height / 2, top: box.top }
  })
  await frame()
  await page.mouse.move(clickPt.x, clickPt.y)
  await frame()

  const measureSwitch = async (which, trigger) => {
    await page.evaluate((target) => {
      const type = target === 'live' ? 'click' : 'keydown'
      window.switchMs = -1
      const listener = (e) => {
        if (target === 'live' && e.detail !== 2) return
        window.removeEventListener(type, listener, true)
        const start = performance.now()
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.switchMs = Math.round(performance.now() - start)
          }),
        )
      }
      window.addEventListener(type, listener, true)
    }, which)
    const start = performance.now()
    await trigger()
    await page.waitForFunction(
      (target) => window.switchMs >= 0 && !!document.querySelector('.paper.' + target),
      which,
    )
    const wall = Math.round(performance.now() - start)
    const frames = await page.evaluate(() => window.switchMs)
    return { wall, frames }
  }

  const enter1 = await measureSwitch('live', () => page.mouse.dblclick(clickPt.x, clickPt.y))
  const landed = await page.evaluate(() => {
    const r = getSelection().getRangeAt(0)
    const box = r.getBoundingClientRect()
    return { top: box.top, col: r.startOffset }
  })
  assert(Math.abs(landed.top - clickPt.top) < 3, 'Caret Y drift: ' + JSON.stringify({ landed, clickPt }))
  assert.equal(landed.col, 4, 'Caret column mismatch')
  const exit1 = await measureSwitch('read', () => page.keyboard.press('Control+e'))
  const enter2 = await measureSwitch('live', () => page.mouse.dblclick(clickPt.x, clickPt.y))
  const exit2 = await measureSwitch('read', () => page.keyboard.press('Control+e'))
  console.log('modeSwitch', JSON.stringify({ enter1, exit1, enter2, exit2, landed }))

  // 3. Ultra-long editing near top: burst typing, backspaces, Enter split, merge, blockquote, undo, save
  await page.locator('.scroll.scroller').first().evaluate((el) => (el.scrollTop = 0))
  await frame()
  await read.locator('p').first().dblclick()
  await live.waitFor()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const firstP = live.locator('p').filter({ hasText: '第0条，' }).first()
  await firstP.evaluate((el) => {
    el.closest('.paper').focus({ preventScroll: true })
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().collapse(node, 4)
  })
  await frame()

  const measureKeys = async (run) => {
    const times = []
    for (const step of run) {
      const t0 = performance.now()
      await step()
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
      times.push(Math.round(performance.now() - t0))
    }
    return stats(times)
  }

  const typed = '一二三四五六七八九十甲乙'
  const typeStats = await measureKeys([...typed].map((ch) => () => page.keyboard.insertText(ch)))
  const backStats = await measureKeys(
    Array.from({ length: 6 }, () => () => page.keyboard.press('Backspace')),
  )
  const kept = typed.slice(0, 6)
  let expected = bodyA.replace('第0条，', '第0条，' + kept)
  await saveAndCheck(expected, 'burst typing + backspace')

  // Enter paragraph split, type, then Backspace merge back
  const splitStart = performance.now()
  await page.keyboard.press('Enter')
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
  const splitMs = Math.round(performance.now() - splitStart)
  await page.keyboard.insertText('切段')
  await saveAndCheck(bodyA.replace('第0条，', '第0条，' + kept + '\n\n切段'), 'enter split')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  const mergeStart = performance.now()
  await page.keyboard.press('Backspace')
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
  const mergeMs = Math.round(performance.now() - mergeStart)
  await saveAndCheck(expected, 'backspace merge')

  // Blockquote edit
  const qLine = live.locator('blockquote p').first()
  await qLine.evaluate((el) => {
    el.scrollIntoView({ block: 'center' })
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().collapse(node, node.textContent.length)
  })
  await frame()
  await page.keyboard.insertText('续')
  expected = expected.replace('> 引用3：保持原始记录与现场测量值一致。', '> 引用3：保持原始记录与现场测量值一致。续')
  await saveAndCheck(expected, 'blockquote edit')

  // Undo everything back to original byte-for-byte
  for (let i = 0; i < 6; i++) {
    const now = await page.locator('.filename[data-save-state]').first().getAttribute('data-save-state')
    if (fs.readFileSync(docAPath).equals(origBytesA) && now === 'saved') break
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+s')
    await page.locator('.filename[data-save-state="saved"]').first().waitFor()
  }
  assert(fs.readFileSync(docAPath).equals(origBytesA), 'Undo did not restore original bytes')
  console.log('editing', JSON.stringify({ typeStats, backStats, splitMs, mergeMs }))

  // 4. Incremental draft IPC under 500k-char dirty Doc A
  await page.locator('.scroll.scroller').first().evaluate((el) => (el.scrollTop = 0))
  await frame()
  await firstP.evaluate((el) => {
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().collapse(node, 4)
  })
  const draftMarker1 = '草稿增补'
  await page.keyboard.insertText(draftMarker1)
  await waitForWorkspace(statePath, (s) => s.unsaved?.docA?.text?.includes(draftMarker1))

  await page.evaluate(() => {
    window.ipcStateSizes = []
    const origPost = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg && msg.op === 'state') {
        const enc = new TextEncoder()
        const len = enc.encode(JSON.stringify(msg)).length
        const opsLen = msg.draftOps ? enc.encode(JSON.stringify(msg.draftOps)).length : 0
        window.ipcStateSizes.push({ len, opsLen, kind: msg.draftOps?.[0]?.kind ?? 'none' })
      }
      return origPost(msg)
    }
  })
  const draftMarker2 = '续写'
  const draftCombined = draftMarker1 + draftMarker2
  await page.keyboard.insertText(draftMarker2)
  await waitForWorkspace(statePath, (s) => s.unsaved?.docA?.text?.includes(draftCombined))
  await page.locator('.scroll.scroller').first().evaluate((el) => (el.scrollTop = 1800))
  await page.waitForFunction(() => window.ipcStateSizes.length >= 2, undefined, { timeout: 6000 })
  const disk = JSON.parse(readCheckpoint(statePath))
  assert.equal(disk.unsaved.docA.text.length, bodyA.length + draftCombined.length)
  assert(disk.unsaved.docA.text.includes(draftCombined))
  const ipcSizes = await page.evaluate(() => window.ipcStateSizes)
  console.log('draftIPC', JSON.stringify({ samples: ipcSizes }))
  assert(
    ipcSizes.every((s) => s.opsLen < 1024 && (s.kind === 'patch' || s.kind === 'same')),
    'Unexpected draftOps payload: ' + JSON.stringify(ipcSizes),
  )
  const scrollSample = ipcSizes.find((s) => s.kind === 'same')
  assert(scrollSample && scrollSample.len < 4096, 'Scroll incremental IPC too large: ' + JSON.stringify(ipcSizes))
  // Restore clean saved state before 4-pane test
  for (let i = 0; i < 4; i++) {
    if (fs.readFileSync(docAPath).equals(origBytesA)) {
      const state = await page.locator('.filename[data-save-state]').first().getAttribute('data-save-state')
      if (state === 'saved') break
    }
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+s')
    await page.locator('.filename[data-save-state="saved"]').first().waitFor()
  }
  assert(fs.readFileSync(docAPath).equals(origBytesA), 'Restore after draft IPC failed')
  await page.keyboard.press('Control+e')
  await read.waitFor()

  // 5. 4-pane high-load workload: Doc A + Doc B (500k) + Shared Doc A + Built-in Browser
  await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
  await page.locator('.pane').nth(1).locator('.paper.read p').first().waitFor()
  // Open Doc B in pane 1 via file message
  await page.locator('.pane').nth(1).locator('.paneTab').click()
  await page.evaluate(
    (p) => chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [p] } })),
    docBPath,
  )
  await page.locator('.pane').nth(1).locator('.paper h1').filter({ hasText: '乙卷' }).waitFor()
  // Split pane 0 to create shared Doc A pane
  await page.locator('.pane').nth(0).locator('.paneTab').click()
  await page.getByRole('button', { name: '上下分栏', exact: true }).first().click()
  await page.locator('.pane').nth(2).waitFor()
  // Open built-in browser pane in a 4th split
  await page.locator('.pane').nth(1).locator('.paneTab').click()
  await page.getByRole('button', { name: '内置浏览器' }).click()
  await page.getByLabel('输入网址').fill(url)
  await page.getByRole('button', { name: '访问', exact: true }).click()
  await page.locator('.pane:has(.browserRoot) .paneTab').filter({ hasText: '参考页' }).waitFor()
  await delay(120)

  const docPanes = page.locator('.pane:has(.paper)')
  assert.equal(await docPanes.count(), 3, 'Expected 3 doc panes + 1 browser pane')
  assert.equal(await page.locator('.pane:has(.browserRoot)').count(), 1, 'Expected 1 browser pane')
  // Anchor Doc B scroll position to verify sibling stability
  const paneBScroller = page.locator('.pane').filter({ hasText: '乙卷' }).locator('.scroll').first()
  await paneBScroller.evaluate((el) => (el.scrollTop = 2400))
  await frame()
  const paneBBefore = await paneBScroller.evaluate((el) => el.scrollTop)

  // Scroll 24 wheel steps on Doc A pane 0 while measuring rAF frame pacing
  const paneAScroller = page.locator('.pane').filter({ hasText: '甲卷' }).first().locator('.scroll').first()
  const boxA = await paneAScroller.boundingBox()
  await page.mouse.move(boxA.x + 120, boxA.y + 140)
  await page.evaluate(() => {
    window.scrollFrames = []
    window.scrollDone = false
    let last = performance.now()
    const tick = () => {
      const now = performance.now()
      window.scrollFrames.push(Math.round(now - last))
      last = now
      if (!window.scrollDone) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  for (let i = 0; i < 24; i++) await page.mouse.wheel(0, 120)
  await delay(80)
  const scrollFrames = await page.evaluate(() => {
    window.scrollDone = true
    return window.scrollFrames.slice(1)
  })
  const paneBAfter = await paneBScroller.evaluate((el) => el.scrollTop)
  assert(Math.abs(paneBAfter - paneBBefore) < 2, 'Sibling Doc B scrolled unexpectedly: ' + paneBBefore + ' -> ' + paneBAfter)

  // Type in shared Doc A pane and verify both shared Doc A panes reflect the edit immediately
  const sharedA = page.locator('.pane').filter({ hasText: '甲卷' }).nth(1)
  await sharedA.locator('.scroll').first().evaluate((el) => (el.scrollTop = 0))
  await frame()
  await sharedA.locator('.paper p').first().dblclick()
  await sharedA.locator('.paper.live').waitFor()
  await sharedA.locator('.paper p').filter({ hasText: '第0条，' }).first().evaluate((el) => {
    el.closest('.paper').focus({ preventScroll: true })
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    getSelection().collapse(node, 4)
  })
  await page.keyboard.insertText('同屏')
  await page.locator('.pane').filter({ hasText: '甲卷' }).first().locator('p').filter({ hasText: '第0条，同屏' }).waitFor()
  await page.keyboard.press('Control+z')
  await sharedA.locator('[data-save-state="saved"]').waitFor()
  assert(fs.readFileSync(docAPath).equals(origBytesA), 'shared pane undo restore disk bytes mismatch')

  console.log(
    'fourPane',
    JSON.stringify({
      scrollStats: stats(scrollFrames),
      paneBBefore,
      paneBAfter,
    }),
  )
  assert.deepEqual(errors, [])
  console.log('PASS extreme 500k-char performance and 4-pane workload')
} finally {
  server.close()
  await quit()
}
