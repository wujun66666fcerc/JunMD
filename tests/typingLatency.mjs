import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
const n = 450
const dir = fs.mkdtempSync(path.join(root, 'typing-')),
  file = path.join(dir, '长文.md')
const words = '每条小路都通向不同的山谷，我们在那里拍下很多照片。'.repeat(3)
const body = Array.from(
  { length: n },
  (_, i) =>
    (i % 10 === 0 ? '## 章节' + i + '\n\n' : '') +
    '编号' +
    i +
    ' ' +
    words +
    (i % 5 === 0 ? '\n\n~~~js\nfunction f' + i + '(a,b){return a + b}\n~~~' : ''),
).join('\n\n')
const disk = (text) => '\ufeff' + text.replaceAll('\n', '\r\n')
fs.writeFileSync(file, disk(body))
const notes = Array.from({ length: 20 }, (_, i) => {
  const quote = '编号' + i * 10 + ' '
  return {
    id: 'n' + i,
    quote,
    at: body.indexOf(quote),
    before: '',
    after: '',
    tags: [],
    kind: 'highlight',
    color: '#ffcf46',
    memo: '示例 ' + i,
  }
})
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records: { doc: { id: 'doc', path: file, name: '长文.md', notes, tags: [], assets: [] } },
  }),
)
const { page, quit, errors, delay } = await launch([file], path.relative(root, profile))
const shared = process.argv.includes('--shared')
const split = process.argv.includes('--split') || shared
try {
  if (split) {
    await page.setViewportSize({ width: 1940, height: 936 })
    await page.waitForSelector('.paper.read p')
    await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
    await page.locator('.paneTab').nth(1).waitFor()
    if (shared)
      await page
        .locator('.pane')
        .nth(1)
        .locator('.paper.read p')
        .nth(100)
        .evaluate((p) => p.scrollIntoView({ block: 'center' }))
    else {
      const other = path.join(dir, '参考.md')
      fs.writeFileSync(other, '# 参考资料\n\n对照页')
      await page.evaluate(
        (path) =>
          chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { action: 'files', data: [path] } }),
          ),
        other,
      )
      await page.getByText('对照页', { exact: true }).first().waitFor()
    }
    await page.locator('.paneTab').first().click()
  }
  const marker = '编号' + Math.floor(n * 0.23) + ' '
  const p = page.locator('.paper p').filter({ hasText: marker }).first()
  await p.evaluate((el) => el.scrollIntoView({ block: 'center' }))

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const { x, y } = await p.boundingBox()
  await page.mouse.dblclick(x + 130, y + 15)
  await page.locator('.paper.live').waitFor()
  const offset = await p.evaluate((el) => {
    const range = getSelection().getRangeAt(0).cloneRange()
    range.setStart(el, 0)
    return range.toString().length
  })
  const at = body.indexOf(marker) + offset
  const burst = async (label, char) => {
    await p.evaluate((el, shared) => {
      const root = el.closest('.paper')
      const section = el.closest('section')
      const peer =
        shared &&
        [...document.querySelectorAll('.pane .paper.read p')]
          .find((p) => p.textContent === el.textContent)
          ?.closest('section')
      if (shared && !peer) throw Error('missing second view of paragraph')
      let behind = 0
      const times = [],
        outside = []
      let mutations = 0
      const observer = new MutationObserver((changes) => {
        for (const r of changes) if (!section.contains(r.target)) mutations++
      })
      observer.observe(root, { subtree: true, attributes: true, childList: true, characterData: true })
      const count = () => {
        const start = performance.now(),
          before = mutations
        requestAnimationFrame(() => {
          times.push(Math.round(performance.now() - start))
          outside.push(mutations - before)
          if (peer && peer.querySelector('p')?.textContent !== section.querySelector('p')?.textContent)
            behind++
        })
      }
      root.addEventListener('beforeinput', count, true)
      window.results = () => {
        observer.disconnect()
        root.removeEventListener('beforeinput', count, true)
        return { times, outside, behind }
      }
    }, shared)
    for (let i = 0; i < 12; i++) {
      await page.keyboard.insertText(char)
      await delay(14)
    }
    await page.waitForTimeout(240)
    const { times, outside, behind } = await page.evaluate(() => window.results())
    assert.equal(behind, 0, 'shared reading view lagged behind typing')
    const median = (a) => a.toSorted((a, b) => a - b)[Math.floor(a.length / 2)]
    console.log(
      label,
      'first / median beforeinput to frame (ms)',
      times[0],
      median(times),
      'median unrelated mutations',
      median(outside),
      times,
    )
    assert.equal(times.length, 12)
    assert((await p.textContent()).includes(char.repeat(12)))
    return median(outside)
  }
  const first = await burst('startup', '行')
  await delay(process.argv.includes('--minute') ? 60000 : 3000)
  const later = await burst('later', '字')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.paper').textContent.includes('字字字'))
  await page.keyboard.insertText('中')
  await p.evaluate((el) => {
    const root = el.closest('.paper')
    window.ime = []
    root.addEventListener(
      'compositionend',
      () => {
        const start = performance.now(),
          node = getSelection().anchorNode
        requestAnimationFrame(() =>
          window.ime.push([Math.round(performance.now() - start), node.isConnected]),
        )
      },
      true,
    )
  })
  for (let i = 0; i < 5; i++) {
    await cdp.send('Input.imeSetComposition', { text: 'wen', selectionStart: 3, selectionEnd: 3 })
    await cdp.send('Input.insertText', { text: '文' })
    await delay(36)
  }
  await delay(180)
  const ime = await page.evaluate(() => window.ime)
  console.log('IME frames and retained text nodes', ime)
  assert.equal(ime.length, 5)
  const retained = ime.some(([, kept]) => kept)
  await cdp.send('Input.imeSetComposition', { text: 'quxiao', selectionStart: 6, selectionEnd: 6 })
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await page.keyboard.insertText('末')
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('尾')
  await page.keyboard.press('Control+s')
  await delay(800)
  const expected = body.slice(0, at) + '行'.repeat(12) + '中' + '文'.repeat(5) + '尾' + body.slice(at)
  assert(fs.readFileSync(file, 'utf8') === disk(expected), 'exact undo, IME and save')
  const own = await p.boundingBox()
  await page.keyboard.insertText('丙')
  await page.mouse.click(own.x + 44, own.y + 16)
  const moved = await p.evaluate((el) => {
    const r = getSelection().getRangeAt(0).cloneRange()
    if (!el.contains(r.startContainer)) return -1
    r.setStart(el, 0)
    return r.toString().length
  })
  assert(moved > 0 && moved < offset, 'immediate click inside the same paragraph')
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.paper').textContent.includes('尾丙'))
  const next = page.locator('.paper p').filter({ hasText: '编号104 ' }).first()
  await page.keyboard.insertText('甲')
  const point = await next.boundingBox()
  await page.mouse.click(point.x + 135, point.y + 14)
  const other = await next.evaluate((el) => {
    const r = getSelection().getRangeAt(0).cloneRange()
    if (!el.contains(r.endContainer)) return -1
    r.setStart(el, 0)
    return r.toString().length
  })
  assert(other >= 0)
  await page.keyboard.insertText('乙')
  await page.keyboard.press('Control+e')
  await page.locator('.pane').first().locator('.paper.read').waitFor()
  await delay(400)
  const firstEdit = expected.replace('文尾', '文尾甲')
  const second = firstEdit.indexOf('编号104 ') + other
  assert(
    fs.readFileSync(file, 'utf8') === disk(firstEdit.slice(0, second) + '乙' + firstEdit.slice(second)),
    'immediate click in following paragraph and mode switch',
  )
  assert.deepEqual(errors, [])
  assert(retained, 'composition replaced the entire paragraph on every commit')
  assert(Math.max(first, later) < 10, 'ordinary input rewrote unrelated sections')
  console.log('PASS first and later typing, undo, IME, immediate save with BOM and CRLF')
} finally {
  await quit()
}
