import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'margin-notes-'))
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)
const file = path.join(dir, '山行手记.md')
fs.copyFileSync('tests/sample.svg', path.join(dir, '图.svg'))
const dense = Array.from({ length: 8 }, (_, i) => '驿站' + (i + 1))
const stress = process.argv.includes('--stress')
const extra = stress ? Array.from({ length: 300 }, (_, i) => '山间观景点【' + i + '】') : []
const passage = [
  '清晨穿过古道，开始今天的旅程。' + '溪水边开着白色的花，山石上长满青苔。'.repeat(6),
  '**直到太阳升起**，才看见对岸的渡口。' + '沿山谷向东，前方是开阔的草原。'.repeat(10),
]
const body = [
  '# 走过山脊的风',
  '## 清晨的林道',
  '推开木门，山谷里的薄雾还没有散。屋檐下，昨夜留下的雨点，沿着松针缓缓落进了水洼。',
  '沿溪而上，过了第二座木桥就是山间小路。停下来听了一会儿，水声里偶尔传来几声鸟鸣。',
  '## 林线之上',
  '风从山口吹来，视野突然开阔。站在这里才看见，**河流转弯的地方**，藏着一片金色的草地。',
  '> 走得慢一点，才看得清沿途的风景。',
  '![图|84](图.svg)',
  '## 下山的路',
  dense.join('　'),
  '沿着石阶慢慢走回山脚。\n\n'.repeat(18),
  '在桥边补水，收好地图。',
  ...passage,
  '回到起点，整理资料。\n\n'.repeat(12),
  ...extra.map((label) => label + '\n\n' + '沿着石阶慢慢走回山脚。\n\n'.repeat(5)),
].join('\n\n')
const original = '\ufeff' + body.replaceAll('\n', '\r\n')
fs.writeFileSync(file, original)
const notes = [
  [
    '山谷里的薄雾',
    [
      '先写近景，再带出山谷。',
      '',
      '沿途的声音',
      '屋檐落雨，石阶上的水珠。',
      '穿过松林，溪水绕开山石。',
      '',
      ...Array.from({ length: 36 }, (_, i) => '第 ' + (i + 1) + ' 处停留，记下山谷里听到的声音。'),
      'ABCD'.repeat(85),
      '最后一行 · 回家',
    ].join('\n'),
  ],
  ['几声鸟鸣', '下次带上录音笔，清晨六点前到木桥。'],
  ['河流转弯的地方', '从这里能看见来时的路。'],
  ['慢一点', '留给自己的一句提醒。'],
  ['图片', '手绘地图可以放在这里。'],
  ['林线之上', '   '],
  ['不存在的摘录', '失效标记不显示'],
  ['补水', '清单\n' + '很长的心得'.repeat(250)],
  [passage.join('\n').replaceAll('**', ''), '重新走一次这段山路，留意每次转弯后的景色。'],
  ...extra.map((label) => [label, '山行笔记。'.repeat(15)]),
  ...dense.map((s, i) => [s, '路线 ' + (i + 1) + ' · 休息十分钟。'.repeat(12)]),
].map(([quote, memo], i) => ({
  id: 'n' + i,
  quote,
  memo,
  at: 0,
  before: '',
  after: '',
  tags: [],
  kind: i % 2 ? 'pen' : 'highlight',
  color: ['#ffcf46', '#66cd9a', '#66b6ff', '#b7a0ff', '#f899b2'][i % 5],
  ...(i === 4 ? { imagesOnly: true, pictures: [{ src: '图.svg', before: '', after: '' }] } : {}),
}))
const pane = {
  id: 'p',
  doc: 'doc',
  mode: 'read',
  outline: true,
  side: 'right',
  width: 205,
  fold: [],
  past: [],
  future: [],
  memory: {},
  spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
}
const shortFile = path.join(dir, '同行笔记.md')
const labels = [...'甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥春秋']
const shortText = '# 时序\n\n' + labels.join(' ')
fs.writeFileSync(shortFile, shortText)
const shortNotes = labels.map((quote, i) => ({
  ...notes[i % 2],
  id: 'n' + i,
  quote,
  memo: '笔记 ' + (i + 1),
}))
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'item', doc: 'doc', name: '', children: [] },
          { id: 'shortItem', doc: 'short', name: '', children: [] },
        ],
      },
    ],
    records: {
      doc: { id: 'doc', name: path.basename(file), path: file, notes, tags: [], assets: [] },
      short: {
        id: 'short',
        name: path.basename(shortFile),
        path: shortFile,
        notes: shortNotes,
        tags: [],
        assets: [],
      },
    },
    started: true,
    active: 'p',
    layout: { pane },
    library: true,
    side: 'left',
    width: 225,
    outer: true,
    unsaved: {},
  }),
)
const { page, delay, shot, errors, quit } = await launch([], path.relative(root, profile))
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const card = (i) => page.locator('[data-memo="n' + i + '"] button').first()
const size = async (width, height = 900) => {
  await page.setViewportSize({ width, height })
  await delay(100)
}
const check = async (expected = notes.length - 2) => {
  await delay(65)
  const result = await page.locator('.preview .scroll').evaluateAll((views) =>
    views.map((view) => {
      const paper = view.querySelector('.paper')
      const box = view.getBoundingClientRect(),
        content = paper.querySelector('section').getBoundingClientRect()
      const items = [...view.querySelectorAll('[data-memo]')].filter(
        (el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility === 'visible',
      )
      const cards = items.map((el) => el.querySelector('button').getBoundingClientRect())
      const problems = []
      const leaders = { left: [], right: [] }
      const sides = []
      for (const [i, card] of cards.entries()) {
        const id = items[i].dataset.memo
        const left = card.right < content.left
        sides.push([id, left ? 'left' : 'right', card.width])
        if (
          (!left && card.left < content.right) ||
          card.left < box.left ||
          card.right > box.right - 16 ||
          card.top < box.top - view.scrollTop - 1 ||
          card.bottom > box.top - view.scrollTop + view.scrollHeight + 1
        )
          problems.push(id + ' outside')
        if (
          cards.some(
            (other, j) =>
              j < i &&
              other.right > card.left &&
              other.left < card.right &&
              other.top < card.bottom &&
              other.bottom > card.top,
          )
        )
          problems.push(id + ' overlap')
        const path = items[i].querySelector('path.leader')
        const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
        leaders[items[i].dataset.side].push({ id, anchor: point.y, top: card.top })
        const anchors = [...paper.querySelectorAll('[data-note="' + id + '"]')].flatMap((el) => [
          ...el.getClientRects(),
        ])
        if (
          !anchors.some(
            (r) =>
              point.y >= r.top - 4 &&
              point.y <= r.bottom + 5 &&
              point.x >= r.left - 8 &&
              point.x <= r.right + 8,
          )
        )
          problems.push(id + ' detached')
      }
      for (const lane of Object.values(leaders)) {
        lane.sort((a, b) => a.top - b.top)
        for (let i = 1; i < lane.length; i++) {
          if (lane[i - 1].anchor > lane[i].anchor + 0.1)
            problems.push('crossing ' + lane[i - 1].id + ' ' + lane[i].id)
        }
      }
      if (view.scrollWidth !== view.clientWidth || Math.abs(view.scrollHeight - paper.offsetHeight) > 1)
        problems.push('changed bounds')
      return { problems, sides, width: box.width }
    }),
  )
  for (const view of result) {
    assert.deepEqual(view.problems, [])
    if (view.sides.length !== expected) {
      console.log(
        result,
        await page
          .locator('.marginNotes')
          .evaluateAll((ls) =>
            ls.map((l) => [
              l.outerHTML.slice(0, 370),
              l.previousElementSibling.querySelectorAll('[data-note]').length,
              getComputedStyle(l.previousElementSibling).padding,
              l.getBoundingClientRect(),
            ]),
          ),
      )
      await shot('margin-debug')
    }
    assert.equal(view.sides.length, expected)
  }
  return result[0]
}
const mark = (i) => page.locator('[data-note="n' + i + '"]').first()
const appearance = async (i) => {
  await delay(180)
  return page
    .locator('[data-memo="n' + i + '"]')
    .first()
    .evaluate((entry) => {
      const view = entry.closest('.scroll')
      const paint = (el) => {
        const s = getComputedStyle(el)
        return [s.backgroundColor, s.outlineColor, s.outlineWidth, s.boxShadow, s.borderColor]
      }
      const wire = entry.querySelector('svg')
      const line = getComputedStyle(wire.querySelector('.leader'))
      const source = [...view.querySelectorAll('[data-note="' + entry.dataset.memo + '"]')].map(paint)
      return {
        source,
        card: paint(entry.querySelector('button')),
        opacity: Number(getComputedStyle(wire).opacity),
        width: parseFloat(line.strokeWidth),
        dash: line.strokeDasharray,
      }
    })
}
const hoverPair = async (i, other, name) => {
  await page.mouse.move(8, 8)
  const before = await appearance(i)
  const normal = await appearance(other)
  await card(i).hover()
  const fromCard = await appearance(i)
  const peer = await appearance(other)
  await mark(i).hover()
  const fromText = await appearance(i)
  console.log(
    'hover',
    name,
    'source changes',
    JSON.stringify(before.source) !== JSON.stringify(fromCard.source),
    'leader opacity',
    before.opacity,
    fromCard.opacity,
    fromText.opacity,
    'peer',
    peer.opacity,
  )
  assert.notDeepEqual(fromCard.source, before.source, 'hovering the note should identify the source')
  assert.notDeepEqual(fromText.card, before.card, 'hovering the source should identify the note')
  assert.ok(fromCard.opacity > before.opacity && fromText.opacity > before.opacity)
  assert.ok(fromCard.width > before.width && fromText.width > before.width)
  assert.equal(fromCard.dash, 'none')
  assert.equal(fromText.dash, 'none')
  assert.deepEqual(fromText.source, fromCard.source)
  assert.deepEqual(fromCard.card, fromText.card)
  assert.ok(peer.opacity < normal.opacity)
  assert.deepEqual(peer.source, normal.source)
  assert.deepEqual(peer.card, normal.card)
  assert.ok((await appearance(other)).opacity < normal.opacity)
  await shot(name)
  await page.mouse.move(8, 8)
  assert.deepEqual(await appearance(i), before)
}
try {
  await size(1800)
  await page.waitForSelector('.paper.read')
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0)
  assert.equal(await page.locator('[data-memo] button:visible').count(), notes.length - 2)
  const first = await check()
  console.log('initial', first.width, first.sides.length, first.sides[0])
  assert.equal(first.sides.find(([id]) => id === 'n0')[1], 'left')
  assert.equal(first.sides.find(([id]) => id === 'n1')[1], 'right')
  const inline = page.locator('.marginEntry textarea')
  const point = await card(1)
    .locator('bdi')
    .evaluate((el) => {
      const r = new Range()
      r.setStart(el.firstChild, 4)
      r.setEnd(el.firstChild, 5)
      const b = r.getBoundingClientRect()
      return [b.left + 1, b.top + b.height / 2]
    })
  const started = performance.now()
  await page.mouse.dblclick(...point)
  await inline.waitFor({ timeout: 1200 })
  console.log('inline edit ms', Math.round(performance.now() - started))
  assert.deepEqual(await inline.evaluate((el) => [el.selectionStart, el.selectionEnd]), [4, 4])
  assert.equal(await page.locator('.bubble').count(), 0)
  await page.keyboard.insertText('新')
  await page.keyboard.press('Control+z')
  assert.equal(await inline.inputValue(), notes[1].memo)
  await page.keyboard.insertText('新')
  await delay(520)
  assert.equal(await page.locator('.bubble').count(), 0)
  await shot('margin-inline')
  await page.locator('.paper h1').click()
  assert.equal(await inline.count(), 0)
  const edited = notes[1].memo.replace('录音笔', '新录音笔')
  assert.equal(await card(1).textContent(), edited)
  await delay(600)
  const stored = JSON.parse(fs.readFileSync(state)).records.doc.notes[1]
  assert.equal(stored.memo, edited)
  for (const field of ['kind', 'color', 'tags', 'quote', 'margin'])
    assert.deepEqual(stored[field], notes[1][field])
  await card(1).click()
  await page.locator('.paper h1').click()
  await delay(420)
  assert.equal(await page.locator('.bubble').count(), 0)
  await card(1).click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), edited)
  assert.equal(await inline.count(), 0)
  await page.locator('.bubble textarea').fill(notes[1].memo)
  await card(0).click()
  await page.locator('.paper h1').click()
  assert.equal(await page.locator('.bubble').count(), 0)
  assert.equal(await card(1).textContent(), notes[1].memo)
  console.log('PASS double-click at character, native undo, single click and outside commit')
  const locate = async (i) => {
    await button('私人笔记').click()
    const start = performance.now()
    await page.locator('.notelist > button').nth(i).click()
    await delay(110)
    assert.equal(await page.locator('.bubble,.noteFocus,.notelist').count(), 0, '定位不应打开编辑框')
    const targets = page.locator('[data-note=n' + i + '], [data-memo=n' + i + '] button')
    const shown = await targets.evaluateAll((els) =>
      els
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => {
          const view = el.closest('.scroll').getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          return {
            visible: rect.bottom > view.top && rect.top < view.bottom,
            pulse: el
              .getAnimations()
              .some((a) => a.id === 'note-location' && a.effect.getTiming().iterations === 2),
          }
        }),
    )
    assert.ok(shown.length >= (i === 5 ? 1 : 2) && shown.every((s) => s.pulse))
    assert.ok(shown[0].visible && shown.at(-1).visible)
    assert.equal(
      await page.evaluate(() => document.getAnimations().filter((a) => a.id === 'note-location').length),
      shown.length,
    )
    console.log(
      'PASS locate without editing (ms, including 110 ms settle)',
      i,
      Math.round(performance.now() - start),
    )
  }
  await locate(8)
  await page.screenshot({ path: path.join(root, 'margin-locate.png') })
  await locate(4)
  await locate(5)
  await page.waitForFunction(() => !document.querySelector('[data-note=n5]').getAnimations().length)
  await page.locator('.preview .scroll').evaluate((el) => (el.scrollTop = 0))
  if (stress) {
    const result = await page.locator('.scroll').evaluate(async (el) => {
      let changes = 0
      const mo = new MutationObserver((list) => (changes += list.length))
      mo.observe(el.querySelector('.marginNotes'), { subtree: true, attributes: true })
      const intervals = []
      let last = performance.now()
      for (let i = 0; i < 80; i++) {
        el.scrollTop = i * 215
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const now = performance.now()
        intervals.push(now - last)
        last = now
      }
      mo.disconnect()
      el.scrollTop = 0
      intervals.sort((a, b) => a - b)
      return { median: intervals[40], p95: intervals[76], max: intervals.at(-1), changes }
    })
    console.log('300 extra notes, scroll frames in ms, layout mutations', result)
    assert.equal(result.changes, 0)
  }
  await hoverPair(0, 1, 'margin-hover')
  // The underlined heading has no memo. It should not dim other notes.
  await mark(5).hover()
  assert.equal(await page.locator('[data-linked]').count(), 0)
  await page.mouse.move(8, 8)
  await card(0).press('Tab')
  assert.equal(await page.locator('[data-memo][data-linked]').getAttribute('data-memo'), 'n0')
  await mark(1).hover()
  assert.equal(await page.locator('[data-memo][data-linked]').getAttribute('data-memo'), 'n1')
  await page.evaluate(() => document.activeElement.blur())
  const grip = (i) => page.locator('[data-memo="n' + i + '"] [role=separator]').first()
  const memo = card(0).locator('span')
  const metrics = () =>
    memo.evaluate((el) => ({
      top: el.scrollTop,
      height: el.clientHeight,
      full: el.scrollHeight,
      view: el.closest('.scroll').scrollTop,
      overflow: el.scrollWidth - el.clientWidth,
    }))
  const wheel = async (delta) => {
    await page.mouse.wheel(0, delta)
    await delay(155)
    return metrics()
  }
  await card(0).hover()
  await delay(400)
  const before = await metrics()
  const down = await wheel(126)
  console.log(
    'memo on wheel',
    before,
    down,
    'text length',
    (await memo.textContent()).length,
    notes[0].memo.length,
  )
  assert.ok(down.top > before.top && down.view === before.view, 'wheel must stay in the note')
  assert.equal(await memo.textContent(), notes[0].memo)
  assert.ok(down.overflow <= 1)
  assert.equal(await page.locator('.controlHint:popover-open').count(), 0)
  await wheel(90000)
  const end = await wheel(120)
  assert.ok(Math.abs(end.top + end.height - end.full) < 2 && end.view === before.view)
  await shot('margin-end')
  const tailOffset = notes[0].memo.indexOf('回家')
  const tailPoint = await memo.locator('bdi').evaluate((el, at) => {
    const r = new Range()
    r.setStart(el.firstChild, at)
    r.setEnd(el.firstChild, at + 1)
    const b = r.getBoundingClientRect()
    return [b.left + 1, b.top + b.height / 2]
  }, tailOffset)
  await page.mouse.dblclick(...tailPoint)
  await inline.waitFor({ timeout: 1200 })
  await delay(65)
  assert.equal(await inline.evaluate((el) => el.selectionStart), tailOffset)
  assert(Math.abs((await inline.evaluate((el) => el.scrollTop)) - end.top) < 2)
  await page.keyboard.press('Enter')
  assert.equal(await inline.inputValue(), notes[0].memo.replace('回家', '\n回家'))
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Escape')
  assert.equal(await card(0).textContent(), notes[0].memo)
  await grip(0).hover()
  assert.equal((await wheel(-90000)).top, 0)
  await card(0).hover()
  await shot('margin-light')
  await card(0).press('End')
  assert.ok(Math.abs((await metrics()).top + before.height - before.full) < 2)
  await card(0).press('Home')
  assert.equal((await metrics()).top, 0)
  const scrollbar = await memo.boundingBox()
  await page.mouse.move(scrollbar.x + scrollbar.width - 3, scrollbar.y + 5)
  await page.mouse.down()
  await page.mouse.move(scrollbar.x + scrollbar.width - 3, scrollbar.y + 78, { steps: 6 })
  await page.mouse.up()
  await delay(80)
  assert.ok((await metrics()).top > 0, 'native scroll thumb should scroll')
  assert.equal(await page.locator('.bubble').count(), 0)
  await card(0).press('Home')
  const box = () => card(0).boundingBox()
  const startBox = await box()
  const resetGrip = async (index, expected) => {
    await grip(index).dblclick()
    // Placement is applied on the next animation frame after the React commit.
    await page.waitForFunction(
      ({ y, height }) => {
        const rect = document.querySelector('[data-memo="n0"] button').getBoundingClientRect()
        return rect.y === y && rect.height === height
      },
      expected,
      { timeout: 1200 },
    )
    assert.deepEqual(await box(), expected)
  }
  const dragMemo = async (dy, cancel = false) => {
    const g = await grip(0).boundingBox()
    const x = g.x + g.width / 2,
      y = g.y + g.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 53, y + dy, { steps: 12 })
    await check()
    const current = await box()
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(90)
    assert.equal(await page.locator('.bubble').count(), 0)
    return current
  }
  const neighbor = await card(3).boundingBox()
  const grown = await dragMemo(224)
  assert.ok(Math.abs(grown.height - startBox.height - 224) < 2 && Math.abs(grown.y - startBox.y) < 2)
  assert.equal(grown.width, startBox.width)
  assert.equal(grown.x, startBox.x)
  assert.deepEqual(await box(), grown)
  assert.notDeepEqual(await card(3).boundingBox(), neighbor)
  await check()
  await shot('margin-grown')
  await dragMemo(-96, true)
  assert.deepEqual(await box(), grown)
  const other = await card(3).boundingBox()
  await page.mouse.move(other.x + 22, other.y + 15)
  await page.mouse.down()
  await page.mouse.move(other.x + 22, other.y - 45, { steps: 9 })
  await check()
  const priority = await card(3).boundingBox()
  assert.ok(Math.abs(priority.y - other.y + 60) < 2)
  assert.ok((await box()).y < grown.y)
  await page.mouse.up()
  await check()
  assert.deepEqual(await card(3).boundingBox(), priority)
  await resetGrip(3, grown)
  await resetGrip(0, startBox)
  await grip(0).press('Home')
  const min = await box()
  assert.ok(min.height < startBox.height)
  await grip(0).press('ArrowDown')
  assert.ok((await box()).height > min.height)
  await grip(0).press('End')
  await check()
  assert.ok((await box()).height > grown.height)
  await resetGrip(0, startBox)
  console.log(
    'PASS complete memo, wheel isolation, live resize, cancel, keyboard and reset',
    startBox.height,
    grown.height,
  )
  await page.mouse.move(10, 10)
  const tops = await page
    .locator('[data-memo]')
    .evaluateAll((items) => items.slice(-8).map((e) => [e.dataset.side, e.getBoundingClientRect().top]))
  for (const [i, [side, y]] of tops.entries()) {
    if (!i) continue
    const [prev, top] = tops[i - 1]
    assert.ok(
      prev === side ? top < y : prev === 'left' && side === 'right',
      'same-row notes should follow the text',
    )
  }
  // Shift the boundary inside a row with mixed underline and highlight.
  const mixed = notes.length - 8
  const splitAt = tops.findIndex(([side]) => side === 'right')
  assert.ok(splitAt > 0 && splitAt < tops.length)
  const from = await card(mixed + splitAt).boundingBox()
  const to = await card(mixed).boundingBox()
  const center = from.y + from.height / 2
  await page.mouse.move(from.x + from.width / 2, center)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, center, { steps: 12 })
  await check()
  await page.mouse.up()
  const denseResult = (await check()).sides.slice(-8)
  assert.equal(denseResult[splitAt][1], 'left')
  for (let i = 0; i <= splitAt; i++) assert.equal(denseResult[i][1], 'left')
  assert.equal(await page.locator('.bubble').count(), 0)
  await shot('margin-same-row')
  await grip(mixed + splitAt).dblclick()
  await check()
  // A single lane cannot hold all 24. Reserve the dragged card's slot
  // before sharing the other cards between the two margins.
  await page.locator('#shortItem').click()
  await page.waitForFunction(() => document.querySelector('.paper h1')?.textContent === '时序')
  const initialRow = await check(24)
  assert.equal(initialRow.sides.at(-1)[1], 'right')
  await hoverPair(7, 5, 'margin-hover-dense')
  const densePoints = await page.locator('.paper [data-note]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: el.dataset.note }
    }),
  )
  assert.equal(densePoints.length, 24)
  const sweep = performance.now()
  for (const p of densePoints) {
    await page.mouse.move(p.x, p.y)
    const pair = await page
      .locator('[data-linked]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.note || n.dataset.memo))
    assert.deepEqual(pair, [p.id, p.id])
  }
  console.log('PASS sweep with 24 pointer moves and pair checks, ms', Math.round(performance.now() - sweep))
  await card(22).hover()
  await shot('margin-hover-right')
  await page.mouse.move(8, 8)
  await check(24)
  assert.equal(await page.locator('[data-linked]').count(), 0)
  const last = await card(23).boundingBox()
  const lane = await card(0).boundingBox()
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2)
  await page.mouse.down()
  await page.mouse.move(lane.x + lane.width / 2, last.y + last.height / 2, { steps: 12 })
  await check(24)
  await page.mouse.up()
  await check(24)
  const docked = await card(23).boundingBox()
  assert.equal(docked.x, lane.x)
  assert.ok(Math.abs(docked.y - last.y) < 1)
  console.log('PASS all 24 visible, horizontal drag', last, docked)
  assert.equal(fs.readFileSync(shortFile, 'utf8'), shortText)
  await shot('margin-24')
  await page.locator('#item').click()
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0)
  await check()
  await button('阅读偏好').click()
  await button('深色').click()
  await page.locator('.preferences [aria-label="关闭"]').click()
  await check()
  await shot('margin-dark')
  await hoverPair(0, 1, 'margin-hover-dark')
  await hoverPair(4, 3, 'margin-hover-photo')
  await button('阅读偏好').click()
  for (const label of ['字号', '行距', '正文宽度']) {
    const input = page.locator('.preferences input[aria-label="' + label + '"]')
    await input.press('End')
    await check()
    await input.press('Home')
    await check()
  }
  await button('恢复默认').click()
  await page.locator('.preferences [aria-label="关闭"]').click()
  await check()
  const drag = async (selector, dx) => {
    const r = await page.locator(selector + ' .sizer').boundingBox()
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 12 })
    const now = await check()
    await page.mouse.up()
    return now
  }
  const start = performance.now()
  const smaller = await drag('.library', 195)
  console.log('12-step drag and geometry check, ms', Math.round(performance.now() - start))
  assert.ok(smaller.sides[0][2] < first.sides[0][2])
  const small = await drag('.outline', -155)
  console.log(
    'dragging, content width and card width',
    smaller.width,
    smaller.sides[0][2],
    small.width,
    small.sides[0][2],
  )
  assert.ok(small.width < smaller.width)
  await shot('margin-narrow')
  await page.locator('.library [aria-label="切换停靠侧"]').click()
  await check()
  await page.locator('.outline [aria-label="切换停靠侧"]').click()
  await check()
  await button('收起文档库').click()
  await button('收起章节大纲').click()
  await check()
  await size(1340)
  await check()
  const entry = page.locator('[data-memo=n8]')
  const head = entry.locator('.marginOrigin')
  const arrow = entry.locator('.leader')
  const segs = page.locator('[data-note=n8]')
  const reveal = (offset) =>
    segs.first().evaluate((el, offset) => {
      const view = el.closest('.scroll')
      view.scrollTop += el.getBoundingClientRect().top - view.getBoundingClientRect().top - offset
      return view.scrollTop
    }, offset)
  await size(1340, 280)
  const startScroll = await reveal(36)
  await check()
  const view = page.locator('.scroll')
  const clip = await view.boundingBox()
  const circle = await head.boundingBox()
  const grabX = circle.x + circle.width / 2
  const grabY = circle.y + circle.height / 2
  assert.ok(grabY < clip.y + clip.height)
  await page.mouse.move(grabX, grabY)
  await page.mouse.down()
  await page.mouse.move(grabX, clip.y + clip.height - 3, { steps: 6 })
  await page.waitForFunction(
    () => {
      const h = document.querySelector('[data-memo=n8] .marginOrigin')
      return Number(h.ariaValueNow) > 1 && h.ariaValueNow === h.ariaValueMax
    },
    null,
    { timeout: 3000 },
  )
  const scrolled = await view.evaluate((el) => el.scrollTop)
  assert.ok(scrolled > startScroll)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(90)
  assert.equal(await head.getAttribute('aria-valuenow'), '1')
  assert.equal(await view.evaluate((el) => el.scrollTop), startScroll)
  console.log('PASS edge scroll on origin drag and Escape', scrolled - startScroll)
  await size(1340)
  await reveal(155)
  await check()
  const moveTo = async (control, y, cancel = false) => {
    const rect = await control.boundingBox()
    const x = rect.x + rect.width / 2
    await page.mouse.move(x, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(x + 24, y, { steps: 9 })
    await check()
    const during = await card(8).boundingBox()
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(110)
    assert.equal(await page.locator('.bubble').count(), 0)
    return during
  }
  const originalBox = await card(8).boundingBox()
  const originalLine = await arrow.getAttribute('d')
  const moved = await moveTo(card(8), originalBox.y + originalBox.height / 2 + 112)
  console.log('moved', originalBox, moved, await card(8).boundingBox())
  assert.ok(Math.abs(moved.y - originalBox.y - 112) < 2 && moved.x === originalBox.x)
  assert.deepEqual(moved, await card(8).boundingBox())
  assert.notEqual(await arrow.getAttribute('d'), originalLine)
  await moveTo(card(8), moved.y - 26, true)
  assert.deepEqual(moved, await card(8).boundingBox())
  const lines = await segs.evaluateAll((els) => [
    ...new Set(els.flatMap((el) => [...el.getClientRects()].map((r) => r.bottom + 2))),
  ])
  assert.ok(lines.length >= 6)
  const rowY = async () => {
    const r = await head.boundingBox()
    return r.y + r.height / 2
  }
  for (const y of [lines[1], lines.at(-1), lines[0], lines.at(-3)]) {
    await moveTo(head, y)
    assert.ok(Math.abs((await rowY()) - y) < 2, 'leader must snap to marked line')
    assert.ok(
      Math.abs((await card(8).boundingBox()).y - moved.y) < 2,
      'moving the line end must leave the card in place',
    )
  }
  const selected = await head.getAttribute('aria-valuenow')
  await head.press('Home')
  await delay(90)
  assert.equal(await head.getAttribute('aria-valuenow'), '1')
  await head.press('End')
  await delay(90)
  assert.equal(await head.getAttribute('aria-valuenow'), await head.getAttribute('aria-valuemax'))
  await moveTo(head, lines.at(-3))
  assert.equal(await head.getAttribute('aria-valuenow'), selected)
  await card(8).press('Alt+ArrowUp')
  await delay(90)
  assert.ok(Math.abs((await card(8).boundingBox()).y - moved.y + 21) < 2)
  await card(8).press('Alt+ArrowDown')
  await delay(90)
  assert.deepEqual(await card(8).boundingBox(), moved)
  await page.mouse.move(20, 100)
  await shot('margin-origin')
  await card(8).hover()
  await shot('margin-hover-runs')
  const fragments = await segs.evaluateAll((els) =>
    els.map((el) => [el.getBoundingClientRect().width > 0, el.hasAttribute('data-linked')]),
  )
  assert.ok(fragments.length >= 3)
  assert.ok(
    fragments.every(([visible, linked]) => visible === linked),
    JSON.stringify(fragments),
  )
  await segs.last().hover()
  assert.equal(await page.locator('[data-linked][data-memo]').getAttribute('data-memo'), 'n8')
  const anchor = () =>
    arrow.evaluate((path) => {
      const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
      return { x: point.x, y: point.y }
    })
  const startPoint = await anchor()
  const row = await segs.evaluateAll((els, y) => {
    const rects = els.flatMap((e) => [...e.getClientRects()]).filter((r) => Math.abs(r.bottom + 2 - y) < 4)
    return [Math.min(...rects.map((r) => r.left)), Math.max(...rects.map((r) => r.right))]
  }, startPoint.y)
  const assigned = JSON.parse(await entry.getAttribute('data-placement'))
  const leftBox = await card(7).boundingBox()
  const across = async (dest, dy = 0, cancel = false) => {
    const a = await card(8).boundingBox()
    const x = a.x + a.width / 2,
      y = a.y + a.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(dest.x + dest.width / 2, y + dy, { steps: 14 })
    await delay(80)
    const during = await card(8).boundingBox()
    const neighbor = await card(7).boundingBox()
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(130)
    const after = await card(8).boundingBox()
    console.log('switch', a.x, during.x, after.x, 'expected', cancel ? a.x : dest.x)
    assert.ok(Math.abs(after.x - (cancel ? a.x : dest.x)) < 1, 'release must dock to chosen margin')
    assert.ok(Math.abs(after.y - (a.y + (cancel ? 0 : dy))) < 1)
    assert.equal(after.width, a.width)
    assert.equal(after.height, a.height)
    assert.equal(await page.locator('.bubble').count(), 0)
    assert.deepEqual(await card(7).boundingBox(), cancel ? leftBox : neighbor)
    assert.equal(await head.getAttribute('aria-valuenow'), selected)
    assert.equal(JSON.parse(await entry.getAttribute('data-placement')).start, assigned.start)
    const point = await anchor()
    assert.ok(Math.abs(point.y - startPoint.y) < 1)
    assert.ok(Math.abs(point.x - (after.x < row[0] ? row[0] - 2 : row[1] + 2)) < 2)
    await check()
  }
  // Cross the midline and return to its dead zone. The leader and
  // reserved slot stay on the chosen side until the pointer crosses back.
  const mid = (moved.x + leftBox.x + moved.width) / 2
  const grab = moved.y + moved.height / 2
  await page.mouse.move(moved.x + moved.width / 2, grab)
  await page.mouse.down()
  await page.mouse.move(mid - 178, grab, { steps: 9 })
  await delay(90)
  const floating = await card(8).boundingBox()
  assert.ok(Math.abs(floating.x + floating.width / 2 - (mid - 178)) < 1)
  assert.ok(Math.abs((await entry.boundingBox()).x - leftBox.x) < 1)
  assert.ok(Math.abs((await anchor()).x - (row[0] - 2)) < 2)
  const photo = page.locator('.paper .photo').first()
  await photo.evaluate((el) => (el.style.caretColor = 'transparent'))
  await shot('margin-floating')
  await photo.evaluate((el) => el.style.removeProperty('caret-color'))
  await page.mouse.move(mid + 4, grab)
  await delay(80)
  assert.equal(await entry.getAttribute('data-side'), 'left')
  await page.mouse.up()
  await delay(90)
  assert.ok(Math.abs((await card(8).boundingBox()).x - leftBox.x) < 1)
  assert.equal(await entry.getAttribute('data-floating'), null)
  await check()
  await across(moved)
  await across(leftBox)
  await across(moved)
  await across(leftBox, -182, true)
  assert.deepEqual(await card(8).boundingBox(), moved)
  await across(leftBox, -182)
  const neighborAfter = await card(7).boundingBox()
  const switched = await card(8).boundingBox()
  assert.notDeepEqual(neighborAfter, leftBox)
  assert.ok(
    neighborAfter.x !== switched.x || neighborAfter.y + neighborAfter.height < switched.y,
    'adjacent leaders must not cross',
  )
  await shot('margin-switch')
  await across(moved, 182)
  await across(leftBox)
  await shot('margin-docked')
  await card(8).press('Alt+ArrowRight')
  await check()
  assert.equal(await entry.getAttribute('data-side'), 'right')
  await card(8).press('Alt+ArrowLeft')
  await check()
  assert.equal(await entry.getAttribute('data-side'), 'left')
  await card(8).click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), notes[8].memo)
  await page.keyboard.press('Escape')
  const pinned = JSON.parse(await entry.getAttribute('data-placement'))
  assert.ok(pinned.start > 100)
  assert.equal(pinned.side, 'left')
  await size(940)
  await check()
  const currentY = await segs.evaluateAll((els, at) => {
    for (const el of els) {
      if (at < el.textContent.length) {
        const r = new Range()
        r.setStart(el.firstChild, at)
        r.setEnd(el.firstChild, at + 1)
        return r.getBoundingClientRect().bottom + 2
      }
      at -= el.textContent.length
    }
  }, pinned.start)
  assert.ok(Math.abs(currentY - (await rowY())) < 4, 'selected character must survive reflow')
  await size(1340)
  await grip(8).press('ArrowDown')
  await delay(95)
  await check()
  console.log('PASS drag bubble, cancel, move origin across runs, anchor after reflow', lines.length, pinned)
  await page.locator('.scroll').evaluate((el) => (el.scrollTop = 0))
  await card(0).click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), notes[0].memo)
  await page.locator('.bubble textarea').fill('改写后的心得。')
  await page.keyboard.press('Control+Enter')
  assert.equal(await card(0).textContent(), '改写后的心得。')
  await card(4).focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.bubble textarea').inputValue(), notes[4].memo)
  await page.locator('.bubble textarea').fill('')
  await page.keyboard.press('Escape')
  await delay(100)
  assert.equal(await card(4).count(), 0)
  assert.equal(await page.locator('.paper [data-note=n4]').count(), 1)
  notes.splice(4, 1)
  await page.locator('.scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await check()
  await card(7).click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), notes.find((n) => n.id === 'n7').memo)
  await page.keyboard.press('Escape')
  await page.locator('.scroll').evaluate((el) => (el.scrollTop = 0))
  await size(880, 690)
  await check()
  await shot('margin-medium')
  await size(660, 690)
  await check()
  await card(0).hover()
  await delay(300)
  assert.equal(await page.locator('.controlHint:popover-open').count(), 0)
  assert.notEqual(await mark(0).getAttribute('data-linked'), null)
  await shot('margin-compact')
  await card(0).click()
  await page.locator('.bubble textarea:focus').waitFor()
  await page.keyboard.press('Escape')
  await size(1340)
  await button('左右分栏').click()
  await size(1920)
  await check()
  assert.equal(await page.locator('.marginNotes').count(), 2)
  await page.keyboard.press('Control+b')
  await check()
  await size(1420)
  await check()
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.edit')
  await check()
  assert.equal(await page.locator('.paper [data-memo]').count(), 0)
  await page.keyboard.press('Control+e')
  await delay(600)
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  const saved = JSON.parse(fs.readFileSync(state)).records.doc.notes
  assert.equal(saved[0].memo, '改写后的心得。')
  assert.equal(saved[4].memo, '')
  assert.equal(saved[8].margin.start, pinned.start)
  assert.ok(saved[8].margin.height > moved.height)
  assert.equal(saved[8].margin.top, pinned.top)
  console.log('PASS margin placement, sidebar resize/dock, dense, keyboard, edit and split, original bytes')
} finally {
  await quit()
}
const reopened = await launch([], path.relative(root, profile))
try {
  const saved = JSON.parse(fs.readFileSync(state)).records.doc.notes[8].margin
  await reopened.page.setViewportSize({ width: 3600, height: 900 })
  const entries = reopened.page.locator('.marginNotes:not(.compact) [data-memo=n8][data-side]')
  await entries.first().waitFor()
  await reopened.delay(250)
  const layouts = await entries.evaluateAll((els) =>
    els.map((el) => {
      const head = el.querySelector('.marginOrigin')
      const box = head.getBoundingClientRect()
      const card = el.getBoundingClientRect()
      return {
        side: el.dataset.side,
        height: card.height,
        top: card.top - box.top - box.height / 2,
        row: +head.ariaValueNow,
        rows: +head.ariaValueMax,
      }
    }),
  )
  console.log('restarted', layouts)
  assert.equal(layouts.length, 2)
  for (const layout of layouts) {
    assert.equal(layout.height, saved.height)
    assert.equal(layout.side, saved.side)
    assert.equal(layout.row, layout.rows - 2)
    assert.ok(Math.abs(layout.top - saved.top) < 2)
  }
  // The same note can be open in two readers. Hover is local to one.
  const readers = reopened.page.locator('.preview .scroll')
  await readers.nth(1).locator('[data-memo=n0] button').hover()
  await reopened.delay(130)
  assert.equal(await readers.first().locator('[data-linked]').count(), 0)
  assert.equal(await readers.nth(1).locator('[data-note=n0][data-linked]').count(), 1)
  await readers.first().locator('[data-note=n1]').first().hover()
  await reopened.delay(130)
  assert.equal(await readers.nth(1).locator('[data-linked]').count(), 0)
  assert.equal(await readers.first().locator('[data-memo=n1][data-linked]').count(), 1)
  await reopened.page.getByRole('button', { name: '私人笔记', exact: true }).click()
  await reopened.page.locator('.notelist > button').nth(8).click()
  await reopened.delay(150)
  const flashing = await readers.evaluateAll((els) =>
    els.map((view) => view.getAnimations({ subtree: true }).filter((a) => a.id === 'note-location').length),
  )
  assert.equal(flashing.filter(Boolean).length, 1, '同一笔记只在发起跳转的分区内提示')
  assert.equal(await reopened.page.locator('.bubble').count(), 0)
  assert.deepEqual(reopened.errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), original)
} finally {
  await reopened.quit()
}
