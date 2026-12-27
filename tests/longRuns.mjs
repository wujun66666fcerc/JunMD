import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'long-rows-'))
const profile = path.join(dir, 'profile'),
  file = path.join(dir, '跨行.md')
const compare = process.argv.includes('--compare')
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: compare } }),
)
const prefix = '出行 A13 桥东路，红梅初开。'.repeat(1600)
const word = '交界处读写'
const text = prefix.slice(0, 20478) + word + ' 甲🌙乙 👩🏽‍🔬 é 12 甲，'.repeat(450) + '最后一站。'
const shapes = [
  'اللغة العربية جميلة العربية نص تجربة 123 '.repeat(260),
  'a'.repeat(15000) + ' 符 左右文',
  'office traffic, efficient ffl ToWe VAVAWA 1.50. '.repeat(200),
  '中abc אבגדה 12 文 שלום 987。'.repeat(330),
  'खुशी! ... क्षत्रिय कौन? हिन्दी लेखन Bangla বাংলা '.repeat(230),
  'é ē ú Ü ⌘️ 👩🏽‍🔬 ⭐️ 🇨🇳 🌙气\u200b 好 ☕︎\u0301'.repeat(330),
  '甲行。\tA 排版 小组数据。 文字\n'.repeat(510).trim(),
  '~~~plain\n' + '中文+substitution() 符$ @room #3\t'.repeat(267) + '\n~~~',
]
const languages = process.argv.includes('--scripts')
const flags = '甲' + '🇨🇳'.repeat(1050) + '乙'
const body =
  text + '\n\n' + (languages ? shapes.join('\n\n') : '下一段。') + (compare ? '\n\n' + flags : '\n')
const bytes = (t) => '\ufeff' + t.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(body))
const { page, quit, delay, errors, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const query = page.locator('.find input').first()
async function match(label, raw = false) {
  await key('Control+f')
  await query.fill(word)
  await page.locator('.find small').filter({ hasText: '1/1' }).waitFor()
  await delay(90)
  const data = await page.evaluate((raw) => {
    const hits = CSS.highlights.get(raw ? 'source-match' : 'find-current')
    if (!hits) return {}
    const selections = [...hits].map((hit) => {
      const r = new Range()
      r.setStart(hit.startContainer, hit.startOffset)
      r.setEnd(hit.endContainer, hit.endOffset)
      return r
    })
    const top = selections[0]?.getClientRects()[0]?.top
    const viewport = document.querySelector(raw ? '.sourceScroll' : '.scroll').getBoundingClientRect()
    return {
      match: selections.map((r) => r.toString()).join(''),
      visible: top > viewport.top - 1 && top < viewport.bottom,
    }
  }, raw)
  console.log('match', label, data)
  assert.equal(data.match, word)
  assert(data.visible)
  await key('Escape')
}
async function geometry(sel) {
  const result = await page
    .locator(sel)
    .first()
    .evaluate((el) => {
      const parent = el.parentElement
      const before = el.getBoundingClientRect()
      const baseline = el.cloneNode(true)
      baseline.normalize()
      // Compare to the same text wrapping continuously, including when IME
      // preedit has shifted the physical lines under the parsed blocks.
      const edges = new Set()
      if (el.matches('.mirror')) {
        let at = 0
        for (const child of baseline.children) {
          child.style.display = 'inline'
          edges.add(at)
          at += child.textContent.length
          edges.add(at - 1)
        }
      }
      Object.assign(baseline.style, {
        position: 'fixed',
        left: '0px',
        top: '0px',
        width: before.width + 'px',
        maxWidth: 'none',
        visibility: 'hidden',
        margin: '0px',
        pointerEvents: 'none',
      })
      parent.append(baseline)
      function positions(root) {
        const box = root.getBoundingClientRect()
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        let node = walker.nextNode(),
          pos = 0,
          count = 0,
          longest = 0
        const points = []
        while (node) {
          longest = Math.max(longest, node.length)
          count++
          for (let i = 0; i < node.length; i++)
            if (
              edges.has(pos + i) ||
              (pos + i) % 1024 < 3 ||
              (pos + i) % 1024 >= 1021 ||
              (pos + i) % 791 === 1
            ) {
              const r = new Range()
              r.setStart(node, i)
              r.setEnd(node, i + 1)
              const rect = r.getBoundingClientRect()
              if (rect.height > 0) points.push([rect.x - box.x, rect.y - box.y])
            }
          pos += node.length
          node = walker.nextNode()
        }
        return { points, count, longest, length: pos, height: box.height }
      }
      const a = positions(el),
        b = positions(baseline)
      baseline.remove()
      if (a.points.length !== b.points.length || a.length !== b.length)
        throw Error('different visible text lengths')
      let delta = Math.abs(a.height - b.height)
      for (let i = 0; i < a.points.length; i++)
        for (let j = 0; j < 2; j++) delta = Math.max(delta, Math.abs(a.points[i][j] - b.points[i][j]))
      return {
        delta,
        rows: a.points.length,
        height: a.height,
        segments: a.count,
        largest: a.longest,
        independent: el.matches('.mirror')
          ? getComputedStyle(el.firstElementChild).display === 'block'
          : undefined,
      }
    })
  console.log(sel, result)
  assert(result.delta < 1, 'unexpected change in wrapped text or character position')
  return result
}
try {
  await page.waitForSelector('.paper.read p')
  await page.setViewportSize({ width: 1030, height: 670 })
  const before = await geometry('.paper.read p')
  if (languages) {
    for (const width of [1015, 1360]) {
      await page.setViewportSize({ width, height: 704 })
      for (let i = 0; i < shapes.length; i++) {
        await geometry(
          '.paper.read section[data-block="' + (i + 1) + '"] ' + (i === shapes.length - 1 ? 'pre' : 'p'),
        )
      }
    }
  }
  await match('read')
  await btn('源码').click()
  await writer.waitFor()
  const src = await geometry('.mirror')
  assert.equal(src.independent, true, 'independent source lines should not reflow the full document')
  await writer.evaluate((el) => {
    el.focus()
    el.setSelectionRange(3, 3)
  })
  const cdp = await page.context().newCDPSession(page)
  const compose = (text) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const tail = page.locator('.mirror > span:last-child')
  const originalTail = await tail.textContent()
  await compose('shanghai')
  assert.equal(
    (await tail.textContent()) === originalTail,
    true,
    'preedit should not rewrite following blocks',
  )
  assert.equal((await writer.inputValue()) === body.slice(0, 3) + 'shanghai' + body.slice(3), true)
  await geometry('.mirror')
  await compose('')
  assert.equal((await writer.inputValue()) === body, true)
  await match('raw', true)
  await key('Control+h')
  await query.fill(word)
  await page.locator('.find input').last().fill('岔路')
  await btn('替换').click()
  await key('Escape')
  assert((await writer.inputValue()) === body.replace(word, '岔路'))
  await key('Control+z')
  assert((await writer.inputValue()) === body)
  const at = text.indexOf(word)
  const select = () =>
    writer.evaluate((el, at) => {
      el.focus()
      el.setSelectionRange(at, at)
    }, at)
  await select()
  await page.keyboard.insertText('新的')
  assert.equal((await writer.inputValue()) === body.slice(0, at) + '新的' + body.slice(at), true)
  await key('Control+z')
  assert.equal((await writer.inputValue()) === body, true)
  await btn('源码').click()
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  if (compare) {
    await writer.waitFor()
    await geometry('.mirror')
    await geometry('.paper.edit p')
    await select()
    await page.keyboard.insertText('新👩🏽‍🔬增')
    await geometry('.mirror')
    await geometry('.paper.edit p')
    await key('Control+z')
    assert.equal((await writer.inputValue()) === body, true)
    await select()
    await writer.evaluate((el, n) => {
      el.setSelectionRange(el.selectionStart, el.selectionStart + n)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    }, word.length)
    await btn('写心得').click()
    await page.locator('.bubble textarea').fill('跨越节点')
    await btn('完成').click()
    assert.equal((await page.locator('mark').allTextContents()).join(''), word)
    await delay(100)
    assert(
      await page
        .locator('mark')
        .first()
        .evaluate((el) => {
          const box = el.closest('.scroller').getBoundingClientRect()
          const r = el.getBoundingClientRect()
          return r.top >= box.top && r.bottom <= box.bottom
        }),
      'creating the margin note hid the marked phrase',
    )
    assert.equal(await page.locator('mark').count(), 1, 'one quote must have one continuous outline')
    if (process.argv.includes('--shots')) await shot('long-note')
    // An unpaired regional indicator changes the pairings across every split.
    const place = body.indexOf(flags) + 1
    await writer.evaluate((el, at) => {
      el.focus()
      el.setSelectionRange(at, at)
    }, place)
    await page.keyboard.insertText('🇦')
    for (const sel of [
      '.mirror > span:last-child',
      '.paper.edit .paperGroup:last-child > section:last-child p',
    ]) {
      const intact = await page.locator(sel).evaluate((el) => {
        const segments = new Intl.Segmenter().segment(el.textContent)
        let at = 0
        for (const node of el.childNodes) {
          if (segments.containing(at)?.index !== at) return false
          at += node.length
        }
        return el.childNodes.length > 1
      })
      assert(intact, sel + ' split a flag across text nodes')
    }
    await key('Control+z')
    assert.equal((await writer.inputValue()) === body, true)
  } else {
    await page.waitForSelector('.paper.live')
    await geometry('.paper.live p')
    await match('live')
  }
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert.equal(fs.readFileSync(file, 'utf8') === bytes(body), true)
  assert.deepEqual(errors, [])
  assert(
    before.largest < 4096 && (languages || src.largest < 4096),
    'unbounded mixed-font run in the displayed text or the source mirror',
  )
} finally {
  await quit()
}
