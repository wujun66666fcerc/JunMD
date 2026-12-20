import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root, traceGrip } from './driver.mjs'
import { execFileSync } from 'node:child_process'
const dir = fs.mkdtempSync(path.join(root, 'treeMove-'))
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
// Keep the test window away from the desktop center. The viewport is set independently.
fs.writeFileSync(path.join(profile, 'window'), '10,10,740,495,0')
const records = {}
const files = [
  '雨后山行',
  '行前清单',
  '沿途小记',
  '海岛日记',
  '拍摄计划',
  '夜访古城',
  '返程车次',
  '湖畔散步',
  ...Array.from({ length: 110 }, (_, i) => '归档笔记 ' + (i + 1)),
].map((name, i) => {
  const doc = 'doc' + i,
    file = path.join(dir, name + '.md')
  if (i < 8)
    fs.writeFileSync(
      file,
      [
        '# ' + name,
        '周日早晨，山脚下的小路还带着昨夜的雨水。',
        '## 出发前',
        '- 查看天气和步道开放情况。\n- 带上水、轻便雨衣和纸质地图。',
        '## 沿途',
        '| 地点 | 时间 | 记录 |\n| --- | --- | --- |\n| 林场入口 | 06:30 | 薄雾 |\n| 第二座木桥 | 07:10 | 水声很近 |\n| 山脊 | 08:20 | 转晴 |',
        '## 山顶的云',
        '云从山谷升起，一点一点地隐入了山林。\n\n'.repeat(125),
      ].join('\n\n'),
    )
  records[doc] = { id: doc, path: file, name: path.basename(file), tags: [], notes: [], assets: [] }
  return { id: 'i' + i, doc, name: '', children: [] }
})
const folder = (id, name, children, fold = false) => ({ id, name, children, fold })
const tree = [
  folder('junmd-home', 'Home', [
    files[0],
    folder('trip', '旅行手记', [files[1], files[2], folder('summer', '夏日海岛', [files[3]], true)]),
    files[4],
    files[5],
    files[6],
  ]),
  folder('ref', '参考资料', [files[7]]),
  folder('past', '往年归档', files.slice(8), true),
]
const workspace = path.join(profile, 'workspace.json')
fs.writeFileSync(
  workspace,
  JSON.stringify({ version: 1, library: true, tree, records, width: 278, outer: true }),
)
const { page, child, quit, shot, delay, errors } = await launch(
  [records.doc0.path],
  path.relative(root, profile),
)
const row = (id) => page.locator('#' + id)
const treeBox = page.locator('.tree')
const pos = async (id, dy = 16) => {
  const b = await row(id).boundingBox()
  return [b.x + 90, b.y + dy]
}
const source = async (id) => {
  const [x, y] = await pos(id)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 7, y)
}
const go = async (xy) => {
  await page.mouse.move(...xy)
  await delay(170)
}
const scan = (preview) =>
  page
    .locator(preview ? '.treeStage .treeRow' : '.treeRow[id]')
    .evaluateAll((els) =>
      els
        .map((el) => [
          el.id || el.dataset.entry,
          Number(el.getAttribute('aria-level') || el.dataset.level),
          ...['x', 'y', 'width', 'height'].map((k) => el.getBoundingClientRect()[k]),
          el.querySelector('span').getBoundingClientRect().x,
        ])
        .sort((a, b) => a[3] - b[3]),
    )
const preview = () => page.locator('.previewDrop').evaluateAll((els) => els.map((el) => el.dataset.entry))
const order = () => page.locator('.treeRow[id]').evaluateAll((els) => els.map((el) => el.id))
const reset = async () => {
  await page.getByRole('button', { name: '撤销移动' }).click()
  await delay(120)
}
const cancel = async () => {
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await delay(80)
  assert.equal(await page.locator('.treeStage').count(), 0)
}
const commit = async () => {
  const before = await scan(true)
  await page.mouse.up()
  await delay(180)
  const after = await scan(false)
  for (const item of before) {
    const row = after.find((r) => r[0] === item[0])
    assert(
      row && item.slice(1).every((v, i) => Math.abs(row[i + 1] - v) < (i ? 1.01 : 0.01)),
      JSON.stringify({ item, row }),
    )
  }
}
try {
  await page.setViewportSize({ width: 1180, height: 724 })
  await page.waitForSelector('.paper h1')
  await traceGrip(page)
  await delay(300)
  const orig = await order()
  const loc = {}
  for (const id of orig) loc[id] = await pos(id)
  const up = await pos('i4', 4)
  const trace = process.argv.includes('--motion')
  if (trace) await page.emulateMedia({ reducedMotion: 'no-preference' })
  const carried = page.locator('.treeCarry')
  const empty = async () => {
    assert.deepEqual(await preview(), [])
    assert.equal(await page.locator('.treeStage').count(), 0)
  }
  const offset = async ([x, y]) => {
    const rect = await carried.boundingBox()
    assert(rect)
    return [rect.x + rect.width / 2 - x, rect.y + rect.height / 2 - y].map((v) =>
      Math.abs(v) < 0.01 ? 0 : v,
    )
  }
  await source('i6')
  await empty()
  const point = [loc.i6[0] + 7, loc.i6[1]]
  const grip = await offset(point)
  assert.deepEqual(grip, [0, 0])
  assert.equal(await page.locator('#i6 > span').evaluate((el) => getComputedStyle(el).visibility), 'hidden')
  assert.equal(await carried.innerText(), '返程车次.md')
  for (const next of [
    [106, 397],
    [112, 396],
    [161, 380],
    [350, 264],
    [454, 301],
    [115, 367],
  ]) {
    await page.mouse.move(...next)
    assert.deepEqual(await offset(next), grip)
    if (next[0] > 300) await empty()
  }
  assert.equal(await carried.evaluate((el) => getComputedStyle(el).transitionDuration), '0s')
  console.log('PASS two-axis pointer lock inside rows and across the document, no easing', grip)
  await cancel()
  assert.equal(await carried.count(), 0)
  await source('i6')
  if (trace) {
    await page.evaluate(() => {
      window.motion = []
      window.times = []
      const observe = () => {
        const peer = document.querySelector('[data-entry=i4]')
        if (peer) {
          motion.push(peer.offsetTop)
          window.times.push(Math.round(performance.now()))
        }
        if (motion.length < 100 && document.querySelector('.treeCarry')) requestAnimationFrame(observe)
      }
      observe()
    })
  }
  await go(up)
  if (trace) {
    const path = await page.evaluate(() => window.motion)
    console.log(
      'Distinct neighbor positions',
      new Set(path).size,
      await page.evaluate(() => window.times.slice(0, 12)),
    )
    assert(new Set(path).size > 2, 'Expected intermediate positions: ' + JSON.stringify(path))
    assert.equal(
      await page.locator('.previewDrop').evaluate((el) => getComputedStyle(el).transitionDuration),
      '0s',
    )
  }
  assert.deepEqual(await preview(), ['i6'])
  await shot('tree-insert')
  await commit()
  assert.deepEqual((await order()).slice(6, 9), ['i6', 'i4', 'i5'])
  await reset()
  assert.deepEqual(await order(), orig)
  console.log('PASS sibling reorder, geometry matches preview, single undo')
  await source('i5')
  await go(loc.summer)
  await shot('tree-folder')
  assert.deepEqual(
    (await scan(true)).slice(5, 8).map((r) => r.slice(0, 2)),
    [
      ['summer', 3],
      ['i5', 4],
      ['i3', 4],
    ],
  )
  await delay(700)
  assert.deepEqual(await order(), orig)
  await cancel()
  assert.deepEqual(await order(), orig)
  assert.equal(await row('summer').getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  assert.equal(JSON.parse(fs.readFileSync(workspace)).tree[0].children[1].children[2].fold, true)
  console.log('PASS folded preview is immediate and temporary, Escape restores selection, fold and order')
  await source('i5')
  await go(loc.summer)
  await commit()
  assert.equal(await row('summer').getAttribute('aria-expanded'), 'true')
  assert.equal(await row('i5').getAttribute('aria-level'), '4')
  await reset()
  console.log('PASS drop into a folded folder, expanded hierarchy and exact placement')
  if (trace) {
    await source('i5')
    await page.mouse.move(...loc.summer)
    await page.mouse.up()
    assert.equal(await row('i5').getAttribute('aria-level'), '4')
    await delay(650)
    const saved = JSON.parse(fs.readFileSync(workspace)).tree
    assert.deepEqual(
      saved[0].children[1].children[2].children.map((n) => n.id),
      ['i5', 'i3'],
    )
    console.log('Immediate release matches persisted order')
    await reset()
  }

  const assertFirst = async (id, parent, sibling) => {
    const rows = await scan(true)
    const index = rows.findIndex((r) => r[0] === parent)
    assert(index >= 0)
    assert.deepEqual(
      rows.slice(index, index + 3).map((r) => r[0]),
      [parent, id, sibling],
    )
    assert.equal(rows[index + 1][1], rows[index][1] + 1)
    assert(Math.abs(rows[index + 1][3] - rows[index][3] - 34) < 1)
  }
  for (let lap = 0; lap < (process.argv.includes('--stress') ? 10 : 1); lap++)
    for (const [parent, first] of [
      ['trip', 'i1'],
      ['summer', 'i3'],
      ['ref', 'i7'],
      ['past', 'i8'],
      ['junmd-home', 'i0'],
    ]) {
      await source('i6')
      const [x, y] = loc[parent]
      await go([x, y])
      await assertFirst('i6', parent, first)
      for (const [dx, dy] of [
        [1, 1],
        [21, 0],
        [42, 7],
        [34, 9],
        [0, 16],
        [4, 1],
      ]) {
        await page.mouse.move(x + dx, y + dy)
        await page.evaluate(() => {
          window.dragPainted = false
          requestAnimationFrame(() => {
            window.dragPainted = true
          })
        })
        await page.waitForFunction(() => window.dragPainted)
        await assertFirst('i6', parent, first)
      }
      if (parent === 'trip' && !lap) await shot('tree-first')
      await commit()
      await reset()
    }
  await source('i6')
  await go(await pos('i1', 2))
  await assertFirst('i6', 'trip', 'i1')
  await commit()
  await reset()
  console.log('PASS pointer jitter, top child seam, headings, expanded, folded, large, Home, root libraries')
  // A minimized WinForms window can retain DOM focus and visibility.
  // Exercise the actual host boundary, without waiting on a suspended compositor.
  const show = (n) =>
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Add-Type -Name Visibility -Namespace Win32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr hwnd,int show);'; [Win32.Visibility]::ShowWindowAsync((Get-Process -Id ${child.pid}).MainWindowHandle,${n})`,
      ],
      { windowsHide: true },
    )
  for (const hidden of [false, true]) {
    await source('i6')
    await go(loc.trip)
    assert.deepEqual(await preview(), ['i6'])
    try {
      if (hidden) show(6)
      else
        await page.evaluate(() => {
          const id = window.gripTrace.at(-1)[4]
          window.dispatchEvent(new PointerEvent('pointermove', { pointerId: id, buttons: 0 }))
        })
      await page.waitForFunction(() => !document.querySelector('.treeCarry,.treeStage'), undefined, {
        polling: 50,
      })
    } finally {
      if (hidden) show(9)
    }
    await page.mouse.up()
    assert.deepEqual(await order(), orig)
    assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
    await source('i6')
    await go(loc.trip)
    await assertFirst('i6', 'trip', 'i1')
    await commit()
    await reset()
  }
  console.log('PASS lost release and real window minimization roll back, next drag commits')
  const area = await treeBox.boundingBox()
  for (const point of [
    [110, area.y + area.height - 80],
    [area.x + 1, loc.i1[1]],
    [133, area.y - 6],
    [420, 270],
  ]) {
    await source('i6')
    await go(loc.summer)
    assert.deepEqual(await preview(), ['i6'])
    await go(point)
    await empty()
    assert.deepEqual(await offset(point), grip)
    if (point[0] === 420) await shot('tree-outside')
    await page.mouse.up()
    assert.deepEqual(await order(), orig)
    assert.equal(await carried.count(), 0)
    assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  }
  await source('i6')
  await go(loc.trip)
  await go([410, 250])
  await empty()
  await go(loc.ref)
  await assertFirst('i6', 'ref', 'i7')
  await commit()
  await reset()
  console.log('PASS blank, gutters, header, outside, cancel after preview, re-entry uses new destination')
  const below = await pos('i6', 28)
  await source('i4')
  await go(below)
  const bottomOrder = (await scan(true)).slice(6, 9).map((r) => r[0])
  assert.deepEqual(bottomOrder, ['i5', 'i6', 'i4'])
  await go(up)
  await empty()
  await page.mouse.up()
  assert.deepEqual(await order(), orig)
  assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  console.log('PASS reversed sibling drag and no-op leave no undo record')
  await source('trip')
  await go(loc.i1)
  await empty()
  await page.mouse.up()
  assert.deepEqual(await order(), orig)
  assert.equal(await page.locator('[aria-label="撤销移动"]').count(), 0)
  const dbEdge = await pos('ref', 3)
  await source('trip')
  await go(dbEdge)
  assert.deepEqual((await scan(true)).find((r) => r[0] === 'trip').slice(0, 2), ['trip', 1])
  await commit()
  assert.equal(await row('trip').getAttribute('aria-level'), '1')
  await reset()
  await source('ref')
  await go(loc.trip)
  await commit()
  assert.equal(await row('ref').getAttribute('aria-level'), '3')
  assert.equal(await row('i7').getAttribute('aria-level'), '4')
  await reset()
  assert.deepEqual(await order(), orig)
  console.log('PASS folder and library promotion, demotion, children and cycle prevention')
  await row('i4').click()
  await row('i6').click({ modifiers: ['Control'] })
  await source('i4')
  await go(loc.summer)
  assert.equal(await carried.locator('b').innerText(), '2')
  assert.deepEqual(await preview(), ['i4', 'i6'])
  await commit()
  assert.deepEqual((await order()).slice(6, 8), ['i4', 'i6'])
  await reset()
  await row('trip').click({ modifiers: ['Control'] })
  await row('i4').click({ modifiers: ['Control'] })
  await row('i1').click({ modifiers: ['Control'] })
  await source('trip')
  await go(loc.ref)
  assert.deepEqual(await preview(), ['trip'])
  await commit()
  assert.equal((await order()).filter((n) => n === 'i1').length, 1)
  await reset()
  console.log('PASS multi-selection preserves relative order, carried descendants appear once')
  await source('i6')
  await go(up)
  await go([460, 240])
  await empty()
  assert.equal(await carried.count(), 1)
  await page.mouse.up()
  assert.deepEqual(await order(), orig)
  await source('i6')
  await go(up)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.deepEqual(await order(), orig)
  assert.equal(await page.locator('.treeStage').count(), 0)
  console.log('PASS leaving the library and focus loss cancel without opening a document')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.library [aria-label="切换停靠侧"]').click()
  await source('i6')
  await go(await pos('i4', 4))
  assert.deepEqual(await preview(), ['i6'])
  assert.equal(
    await page.locator('.previewDrop').evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  )
  await page.evaluate(() => {
    for (const row of document.querySelectorAll('.treeRow[id]'))
      if (row.hasPointerCapture(1)) row.releasePointerCapture(1)
  })
  await page.mouse.move(1050, 320)
  await page.mouse.up()
  assert.deepEqual(await order(), orig)
  assert.equal(await page.locator('.treeStage').count(), 0)
  await page.locator('.library [aria-label="切换停靠侧"]').click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  console.log('PASS right dock, reduced motion, loss of pointer capture')
  await row('past').click()
  await delay(100)
  const sc = () => treeBox.evaluate((el) => el.scrollTop)
  const viewport = await treeBox.boundingBox()
  const top = viewport.y + 3,
    bottom = viewport.y + viewport.height - 3
  const x = viewport.x + viewport.width / 2
  const paper = page.locator('.scroll').first()
  await paper.evaluate((el) => (el.scrollTop = 670))
  const originalScroll = await paper.evaluate((el) => el.scrollTop)
  await source('i2')
  await go([x, bottom])
  const down1 = await sc()
  await delay(450)
  const down2 = await sc()
  assert(down1 > 10 && down2 > down1 + 120, JSON.stringify({ down1, down2 }))
  await go([x, (top + bottom) / 2])
  const idle = await sc()
  await delay(150)
  assert.equal(await sc(), idle)
  await go([x, top])
  const up1 = await sc()
  await delay(210)
  const up2 = await sc()
  assert(up1 < idle && up2 < up1 - 60, JSON.stringify({ idle, up1, up2 }))
  assert.equal(await paper.evaluate((el) => el.scrollTop), originalScroll)
  await cancel()
  assert.equal(await sc(), 0)
  console.log(
    'PASS both edges scroll while stationary, center stops, body independent, cancel restores',
    down1,
    down2,
    up1,
    up2,
  )
  await source('i5')
  await go([x, bottom])
  await delay(490)
  await go([x, (top + bottom) / 2])
  const sorted = await scan(true)
  const at = sorted.findIndex((r) => r[0] === 'i5')
  assert(at > 0)
  const anchor = sorted[at - 1][0]
  await commit()
  const after = await order()
  assert.equal(after[after.indexOf('i5') - 1], anchor)
  assert.equal(after.filter((id) => id === 'i5').length, 1)
  console.log('PASS exact insertion after auto-scroll', anchor)

  await treeBox.evaluate((el) => (el.scrollTop = 1280))
  await delay(80)
  const middle = await sc()
  const midSource = await treeBox.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [...el.querySelectorAll('.treeRow')].find(
      (r) => Math.abs(r.getBoundingClientRect().top - (box.y + box.height / 2)) < 20,
    ).id
  })
  await source(midSource)
  await delay(120)
  assert.equal(await sc(), middle)
  await go([x, top])
  assert((await sc()) < middle)
  await cancel()
  assert.equal(await sc(), middle)
  console.log('PASS pickup mid-scroll never jumps, precise rollback')
  await treeBox.evaluate((el) => (el.scrollTop = el.scrollHeight - el.clientHeight - 220))
  await delay(80)
  await source('i108')
  await go([x, bottom])
  await delay(400)
  assert.deepEqual(await preview(), ['i108'])
  const edgeScroll = await sc()
  await delay(100)
  assert.equal(await sc(), edgeScroll)
  await commit()
  assert.deepEqual((await order()).slice(-2), ['i117', 'i108'])
  await reset()
  console.log('PASS holding the bottom edge keeps the last row under the pointer through release')
  await treeBox.evaluate((el) => (el.scrollTop = 0))
  await delay(100)
  await row('past').click()
  const newPath = path.join(dir, '后来补记.md')
  fs.writeFileSync(newPath, '# 后来补记')
  const cdp = await page.context().newCDPSession(page)
  const drop = async (type, [x, y]) =>
    cdp.send('Input.dispatchDragEvent', {
      type,
      x,
      y,
      data: { items: [], files: [newPath], dragOperationsMask: 1 },
    })
  const overFolder = await pos('summer')
  await drop('dragEnter', overFolder)
  await drop('dragOver', overFolder)
  await page.waitForSelector('.treeStage .previewDrop')
  await delay(180)
  assert.equal(await page.locator('.previewDrop').getAttribute('data-level'), '4')
  await drop('drop', overFolder)
  await page.waitForSelector('.treeRow[id]:has-text("后来补记.md")')
  assert.equal(
    await page.locator('.treeRow[id]').filter({ hasText: '后来补记.md' }).getAttribute('aria-level'),
    '4',
  )
  assert.equal(await page.locator('.treeStage').count(), 0)
  assert.equal(await row('summer').evaluate((el) => el.nextElementSibling.textContent), '后来补记.md')
  assert.equal(fs.readFileSync(newPath, 'utf8'), '# 后来补记')
  console.log('PASS external file placement matches the prospective folder and keeps original')

  assert.deepEqual(errors, [])
} catch (err) {
  // A WebView screenshot can itself time out after an interrupted drag.
  // Preserve the first failure and capture state before the screenshot delay.
  try {
    console.error(
      'drag state',
      await page.evaluate(() => [document.visibilityState, document.hasFocus(), window.gripTrace]),
      await preview(),
      (await scan(true)).slice(0, 16),
    )
  } catch (diagnostic) {
    console.error('Failed to capture drag diagnostics', diagnostic)
  }
  throw err
} finally {
  await quit()
}
