import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'sidebar-resize-'))
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)

// Sample A: medium-long document with Mermaid diagram and margin memos (reproduces redis.md scenario).
const fileA = path.join(dir, 'redis-note.md')
const sectionA = (i) =>
  `## 第 ${i + 1} 章 缓存原理\n\n` +
  `Redis 本身是一个独立运行的程序，通常监听服务器的 6379 端口，主要使用内存存储数据。Key -> Value 是它最基本的数据组织形式，读取延迟极低。\n\n` +
  (i === 0
    ? '```mermaid\nflowchart TD\n  A[查询请求] --> B{命中缓存?}\n  B -->|是| C[直接返回]\n  B -->|否| D[查询 MySQL]\n  D --> E[写入 Redis]\n```\n\n'
    : '') +
  `SET product:${100 + i} ${i * 10}\n\n`
const bodyA =
  '# Redis 核心笔记\n\n' +
  '## 开篇概览\n\n' +
  'Redis 本身是一个独立运行的程序，通常监听服务器的 6379 端口，主要使用内存存储数据。它的最基本数据组织形式是：Key → Value，即键值对，读取延迟极低。\n\n' +
  '```mermaid\nflowchart TD\n  A[查询请求] --> B{命中缓存?}\n  B -->|是| C[直接返回]\n  B -->|否| D[查询 MySQL]\n  D --> E[写入 Redis]\n```\n\n' +
  '```redis\nSET product:101 100\nSET product:102 60\n```\n\n' +
  Array.from({ length: 160 }, (_, i) => sectionA(i)).join('')
const bytesA = Buffer.from(bodyA, 'utf8')
fs.writeFileSync(fileA, bytesA)

// Sample B: very long document (~85 paperGroups, previously degraded to detached guide line).
const fileB = path.join(dir, 'long-note.md')
const bodyB =
  '# 超长笔记拖动压测\n\n' +
  Array.from(
    { length: 680 },
    (_, i) =>
      `## 小节 ${i + 1}\n\n` +
      '沿着河岸记录水位变化、桥墩刻度与岸边植物分布，用于检查侧栏实时拖动时的重排稳定性与滚动条对齐。'.repeat(
        2,
      ) +
      '\n\n',
  ).join('')
const bytesB = Buffer.from(bodyB, 'utf8')
fs.writeFileSync(fileB, bytesB)

const notesA = [
  {
    id: 'm0',
    quote: 'Key → Value，即键值对',
    memo: '不管是什么数据结构，全部都是以这种 kv 的形式存储的吗？只不过每个数据结构内部存储的样式不一样。',
    at: 0,
    before: '',
    after: '',
    tags: [],
    kind: 'highlight',
    color: '#66b6ff',
  },
  {
    id: 'm1',
    quote: '主要使用内存存储数据。它的最基本数据组织形式',
    memo: '作为单独进程部署在内存中，配合持久化策略避免重启丢失数据。',
    at: 0,
    before: '',
    after: '',
    tags: [],
    kind: 'pen',
    color: '#66cd9a',
  },
]

const workspace = path.join(profile, 'workspace.json')
fs.writeFileSync(
  workspace,
  JSON.stringify({
    version: 1,
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'itemA', doc: 'docA', name: '', children: [] },
          { id: 'itemB', doc: 'docB', name: '', children: [] },
        ],
      },
    ],
    records: {
      docA: { id: 'docA', name: 'redis-note.md', path: fileA, notes: notesA, tags: [], assets: [] },
      docB: { id: 'docB', name: 'long-note.md', path: fileB, notes: [], tags: [], assets: [] },
    },
    started: true,
    active: 'p',
    layout: {
      pane: {
        id: 'p',
        doc: 'docA',
        mode: 'read',
        outline: true,
        side: 'right',
        width: 240,
        fold: [],
        past: [],
        future: [],
        memory: {},
        spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
      },
    },
    library: true,
    side: 'left',
    width: 242,
    outer: true,
    unsaved: {},
  }),
)

const { page, delay, errors, quit, shot } = await launch([], path.relative(root, profile))
const checkMidDrag = async (label) => {
  await delay(60)
  const report = await page.evaluate(() => {
    const bodyCls = [...document.body.classList]
    const center = document.querySelector('.center')
    const sheets = document.querySelector('.sheets')
    const scroll = document.querySelector('.preview .scroll')
    const rail = document.querySelector('.preview .rail')
    const cRect = center.getBoundingClientRect()
    const sRect = sheets.getBoundingClientRect()
    const scRect = scroll.getBoundingClientRect()
    const rRect = rail && !rail.hidden ? rail.getBoundingClientRect() : null
    const paper = document.querySelector('.paper')
    const content = paper.querySelector('section')?.getBoundingClientRect()
    const memos = [...document.querySelectorAll('[data-memo]')]
      .filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility === 'visible')
      .map((el) => {
        const b = el.querySelector('button').getBoundingClientRect()
        return {
          id: el.dataset.memo,
          width: b.width,
          left: b.left,
          right: b.right,
          inside: b.left >= scRect.left - 1 && b.right <= scRect.right - 15,
          overlapsContent:
            content && b.right > content.left + 1 && b.left < content.right - 1,
        }
      })
    return {
      draggingLayout: bodyCls.includes('draggingLayout'),
      draggingCol: bodyCls.includes('draggingCol'),
      centerW: Math.round(cRect.width),
      sheetsW: Math.round(sRect.width),
      sheetsDiff: Math.abs(sRect.width - cRect.width),
      railDiff: rRect ? Math.abs(rRect.right - cRect.right) : 0,
      scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
      memos,
      compact: document.querySelector('.marginNotes')?.classList.contains('compact') ?? false,
    }
  })
  console.log(label, JSON.stringify(report))
  assert.equal(report.draggingLayout, true, label + ' should have draggingLayout')
  assert.equal(report.draggingCol, true, label + ' should have draggingCol')
  assert(report.sheetsDiff <= 1, label + ' sheets width must match center: ' + report.sheetsDiff)
  assert(report.railDiff <= 1, label + ' rail right edge must match center: ' + report.railDiff)
  assert(report.scrollOverflow <= 1, label + ' scroll must not overflow: ' + report.scrollOverflow)
  for (const m of report.memos) {
    assert(m.inside, label + ' memo outside viewport: ' + JSON.stringify(m))
    assert(!m.overlapsContent, label + ' memo overlaps content: ' + JSON.stringify(m))
  }
  return report
}

try {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1440, height: 860 })
  await page.waitForSelector('.paper.read h1')
  await page.waitForSelector('.diagram svg')
  await delay(250)

  // Verify fixed CSS variables (--edge / --ink) on outlineTools controls.
  const toolStyles = await page.evaluate(() => {
    const input = document.querySelector('.outlineTools input')
    const btn = document.querySelector('.outlineFoldBtn')
    const isVisibleBorder = (el) => {
      const s = getComputedStyle(el)
      return parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && s.borderTopColor !== 'rgba(0, 0, 0, 0)'
    }
    return {
      dpr: devicePixelRatio,
      inputBorder: isVisibleBorder(input),
      btnBorder: isVisibleBorder(btn),
      inputBorderWidth: getComputedStyle(input).borderTopWidth,
      btnBorderWidth: getComputedStyle(btn).borderTopWidth,
      inputColor: getComputedStyle(input).color,
      inputBorderColor: getComputedStyle(input).borderTopColor,
      btnBorderColor: getComputedStyle(btn).borderTopColor,
    }
  })
  console.log('outlineTools styles', JSON.stringify(toolStyles))
  assert(toolStyles.inputBorder, 'outlineTools input border must be visible')
  assert(toolStyles.btnBorder, 'outlineFoldBtn border must be visible')

  // Capture idle light screenshot with diagram, margin notes, fixed outline controls.
  await shot('resize-light-idle')

  // Drag library sizer wider while holding mouse down and inspect mid-drag WYSIWYG state.
  const libSizer = await page.locator('.library .sizer').boundingBox()
  const lx = libSizer.x + libSizer.width / 2
  const ly = libSizer.y + libSizer.height / 2
  await page.mouse.move(lx, ly)
  await page.mouse.down()
  await page.mouse.move(lx + 150, ly, { steps: 10 })
  const midLib = await checkMidDrag('library+150')
  await shot('resize-mid-drag-light')
  // Verify Escape cancels drag and restores original width.
  const libAfterDrag = (await page.locator('.library').boundingBox()).width
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(80)
  const libAfterEsc = (await page.locator('.library').boundingBox()).width
  assert(Math.abs(libAfterEsc - 242) <= 2, `Escape should restore library width, got ${libAfterEsc}`)
  assert(libAfterDrag > libAfterEsc + 100, 'Library should have widened mid-drag')

  // Drag outline sizer wider to narrow the center column and verify memos adapt in real time.
  const outSizer = await page.locator('.outline .sizer').boundingBox()
  const ox = outSizer.x + outSizer.width / 2
  const oy = outSizer.y + outSizer.height / 2
  const widthBefore = (await page.locator('.outline').boundingBox()).width
  await page.mouse.move(ox, oy)
  await page.mouse.down()
  await page.mouse.move(ox - 160, oy, { steps: 10 })
  const midOut = await checkMidDrag('outline+160')
  if (midOut.memos.length && midLib.memos.length) {
    assert(midOut.centerW !== midLib.centerW, 'Center width should update live')
  }
  await page.mouse.up()
  await delay(100)
  const widthAfter = (await page.locator('.outline').boundingBox()).width
  assert(widthAfter > widthBefore + 100, 'Outline should stay widened after release')

  // Double-click outline sizer restores default width (220px).
  const outSizer2 = await page.locator('.outline .sizer').boundingBox()
  await page.mouse.dblclick(outSizer2.x + outSizer2.width / 2, outSizer2.y + outSizer2.height / 2)
  await delay(100)
  const widthReset = (await page.locator('.outline').boundingBox()).width
  assert(Math.abs(widthReset - 220) <= 2, `Double-click should reset outline width to 220, got ${widthReset}`)

  // Dark theme visual check + Command Palette check.
  await page.getByRole('button', { name: '阅读偏好', exact: true }).click()
  await page.getByRole('button', { name: '深色', exact: true }).click()
  await page.keyboard.press('Escape')
  await delay(120)
  await shot('resize-dark-idle')

  await page.keyboard.press('Control+Shift+P')
  await page.waitForSelector('.paletteDialog[open]')
  await delay(120)
  const paletteStyle = await page.evaluate(() => {
    const active = document.querySelector('.paletteItem.active')
    const wrap = document.querySelector('.paletteInputWrap')
    const kbd = document.querySelector('.paletteItem kbd')
    return {
      activeBg: active ? getComputedStyle(active).backgroundColor : '',
      wrapBorder: wrap ? parseFloat(getComputedStyle(wrap).borderBottomWidth) : 0,
      kbdBorder: kbd ? parseFloat(getComputedStyle(kbd).borderTopWidth) : 0,
    }
  })
  console.log('paletteStyle', JSON.stringify(paletteStyle))
  assert(paletteStyle.wrapBorder > 0, 'paletteInputWrap bottom border should be visible')
  await shot('resize-palette-dark')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.paletteDialog[open]', { state: 'detached' })

  // Split view WordCountPop anchoring check: open popup in left pane.
  await page.getByRole('button', { name: '左右分栏', exact: true }).click()
  await delay(150)
  await page.locator('.pane').first().locator('.paneTab').click()
  await delay(80)
  const firstCountBtn = page.locator('.pane').first().locator('.wordCount')
  await firstCountBtn.click()
  await page.waitForSelector('.wordCountPop')
  const popCheck = await page.evaluate(() => {
    const pane = document.querySelectorAll('.pane')[0].getBoundingClientRect()
    const btn = document.querySelectorAll('.pane')[0].querySelector('.wordCount').getBoundingClientRect()
    const pop = document.querySelector('.wordCountPop').getBoundingClientRect()
    return {
      aboveBtn: pop.bottom <= btn.top + 1,
      nearBtnRight: Math.abs(pop.right - btn.right) <= 12,
      insideLeftPane: pop.left >= pane.left - 8 && pop.right <= pane.right + 8,
    }
  })
  console.log('wordCountPop', JSON.stringify(popCheck))
  assert(popCheck.aboveBtn && popCheck.nearBtnRight && popCheck.insideLeftPane, 'WordCountPop must anchor to clicked pane button')
  await page.keyboard.press('Escape')
  await page.locator('.pane').last().locator('.closePane').click()
  await delay(120)

  // Switch to light theme & very long document (Sample B, ~85 paperGroups) and benchmark 36-frame live resize.
  await page.getByRole('button', { name: '阅读偏好', exact: true }).click()
  await page.getByRole('button', { name: '浅色', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('#itemB').click()
  await page.waitForFunction(() => document.querySelector('.paper h1')?.textContent.includes('超长笔记拖动压测'))
  await delay(250)
  const groups = await page.locator('.paperGroup').count()
  console.log('Sample B paperGroups:', groups)
  assert(groups >= 76, `Expected >= 76 paperGroups to cover old guide threshold, got ${groups}`)

  const perf = await page.evaluate(async () => {
    const sizer = document.querySelector('.library .sizer')
    const r = sizer.getBoundingClientRect()
    const x0 = r.left + r.width / 2
    const y0 = r.top + r.height / 2
    const send = (type, dx) =>
      sizer.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x0 + dx,
          clientY: y0,
          isPrimary: true,
          pointerId: 1,
        }),
      )
    const frames = []
    const widths = new Set()
    const startSheets = document.querySelector('.sheets').getBoundingClientRect().width
    send('pointerdown', 0)
    let last = performance.now()
    for (let i = 1; i <= 36; i++) {
      const dx = i <= 18 ? i * 6 : (36 - i) * 6
      send('pointermove', dx)
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      frames.push(now - last)
      last = now
      widths.add(Math.round(document.querySelector('.sheets').getBoundingClientRect().width))
    }
    const endMidDiff = Math.abs(
      document.querySelector('.preview .rail').getBoundingClientRect().right -
        document.querySelector('.center').getBoundingClientRect().right,
    )
    const guideTransform = sizer.style.transform
    send('pointerup', 0)
    frames.sort((a, b) => a - b)
    return {
      p50: Math.round(frames[18] * 10) / 10,
      p95: Math.round(frames[33] * 10) / 10,
      max: Math.round(frames[35] * 10) / 10,
      distinctSheetsWidths: widths.size,
      startSheets: Math.round(startSheets),
      endMidDiff: Math.round(endMidDiff * 10) / 10,
      guideTransform,
    }
  })
  console.log('Sample B 36-frame live resize:', JSON.stringify(perf))
  assert(perf.distinctSheetsWidths >= 10, 'Sheets must resize continuously on long doc: ' + perf.distinctSheetsWidths)
  assert(perf.endMidDiff <= 1, 'Rail must stay aligned on long doc: ' + perf.endMidDiff)
  assert.equal(perf.guideTransform, '', 'Sizer must not use detached transform guide')

  // Verify source files untouched & zero console/page errors.
  assert(fs.readFileSync(fileA).equals(bytesA), 'fileA must not be modified')
  assert(fs.readFileSync(fileB).equals(bytesB), 'fileB must not be modified')
  assert.deepEqual(errors, [])
  console.log('PASS sidebarResize WYSIWYG, CSS vars, palette, wordCountPop, and long-doc live resize')
} catch (e) {
  await shot('resize-error')
  throw e
} finally {
  await quit()
}
