import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'navigation-'))
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)
const titles = [
  '山间手记',
  '雾里的林道',
  '日出时刻',
  '沿溪步行路线与沿途可停留的地方',
  '行囊清单',
  '观鸟记录',
]
const article =
  [
    '# 雾里的林道',
    '夜里下过一阵小雨。清晨推窗，山腰以下是薄薄一层白，近处的松针上还挂着水珠。',
    '## 上山的路',
    '沿着溪水往上走，过第二座木桥后右转。这里的石阶长满了青苔，走得慢些，反而能听见很远的鸟鸣。',
    '> 走到林线边缘时，雾散了。山谷的轮廓一点一点显出来。',
    '## 随手记下',
    '- 在老杉树下停留，听风穿过树梢。\n- 拐角有一小块空地，适合架起相机。\n- 下山沿原路返回，在桥边补水。',
    '## 途经地点',
    '| 地点 | 到达时间 | 记录 |\n| --- | --- | --- |\n| 林场入口 | 06:30 | 薄雾 |\n| 第二座木桥 | 07:10 | 水声很近 |\n| 山脊 | 08:20 | 转晴 |',
  ].join('\n\n') +
  '\n\n' +
  '云从山谷升起，顺着风的方向，慢慢地隐入了山林。\n\n'.repeat(225)
const records = {}
const rows = titles.map((name, i) => {
  const file = path.join(dir, name + '.md')
  const doc = 'doc' + i
  fs.writeFileSync(file, i === 1 ? article : '# ' + name + '\n\n' + '一段文字。\n\n'.repeat(215))
  records[doc] = { id: doc, name: path.basename(file), path: file, notes: [], tags: [], assets: [] }
  return { id: 'item' + i, name: '', doc, children: [] }
})
const group = (id, name, ...children) => ({ id, name, children })
const tree = [
  group(
    'junmd-home',
    'Home',
    rows[0],
    group('trip', '山野旅行', rows[1], rows[2], group('plans', '出发前', rows[3], rows[4])),
    rows[5],
  ),
  group('books', '读书笔记'),
]
const pane = {
  id: 'p',
  doc: 'doc0',
  mode: 'read',
  outline: false,
  side: 'right',
  width: 230,
  memory: {},
  past: [],
  future: [],
  fold: [],
  spot: { y: 0, dy: 0, offset: 0, ratio: 0 },
}
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    tree,
    records,
    layout: { pane },
    active: 'p',
    started: true,
    library: true,
    side: 'left',
    outer: true,
    width: 260,
    unsaved: {},
  }),
)

const { page, quit, errors, delay, shot } = await launch([], path.relative(root, profile))
const key = (name) => page.keyboard.press(name)
const item = (i) => page.locator('#item' + i)
const title = (i) =>
  page.waitForFunction((text) => document.querySelector('.paper.read h1')?.textContent === text, titles[i])
const selected = () =>
  page.locator('.treeRow[aria-selected=true]').evaluateAll((items) => items.map((n) => n.id))
const scrollTop = () => page.locator('.scroll').evaluate((el) => el.scrollTop)
try {
  await page.setViewportSize({ width: 1150, height: 710 })
  await title(0)
  const pathX = await page
    .locator('.treeRow')
    .evaluateAll((items) =>
      items.map((row) => [
        Number(row.getAttribute('aria-level')),
        row.querySelector('span').getBoundingClientRect().x,
      ]),
    )
  assert.deepEqual(
    pathX.map((x) => x[0]),
    [1, 2, 2, 3, 3, 3, 4, 4, 2, 1],
  )
  for (const [level, x] of pathX) assert.equal(x - pathX[0][1], 21 * (level - 1))
  assert.deepEqual(await selected(), ['item0'])
  console.log('PASS four levels, equal sibling text offsets for folders and files', JSON.stringify(pathX))

  // Hold a real disk read across two user selections. Release it only after
  // the second file is visible and wait for the native response.
  await page.evaluate((path) => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.sent = 0
    window.doubleFrames = 0
    window.monitor = new MutationObserver(() => {
      if (document.querySelectorAll('.treeRow.current,.treeRow.chosen').length > 1) ++window.doubleFrames
    })
    window.monitor.observe(document.querySelector('.tree'), {
      attributeFilter: ['class', 'aria-selected'],
      subtree: true,
    })
    chrome.webview.postMessage = (data) => {
      if (data.op !== 'read' || data.path !== path) return send(data)
      window.sent++
      window.releaseRead = () => {
        chrome.webview.postMessage = send
        const response = ({ data: result }) => {
          if (result.id !== data.id) return
          chrome.webview.removeEventListener('message', response)
          window.responded = true
        }
        chrome.webview.addEventListener('message', response)
        send(data)
      }
    }
  }, records.doc2.path)
  await item(2).click()
  assert.deepEqual(await selected(), ['item2'])
  await title(0)
  await item(0).click()
  await item(2).click()
  await item(1).click()
  await title(1)
  assert.equal(await page.evaluate(() => window.sent), 1)
  await page.evaluate(() => window.releaseRead())
  await page.waitForFunction(() => window.responded)
  await delay(120)
  await title(1)
  assert.deepEqual(await selected(), ['item1'])
  await page.mouse.move(530, 380)
  await shot('navigation')
  console.log('PASS only last click commits after a delayed disk response, pending reads coalesced')
  const samples = await page.evaluate(async () => {
    const times = []
    for (let i = 0; i < 8; i++) {
      const target = document.getElementById('item' + [2, 1][i % 2])
      const start = performance.now()
      target.click()
      await new Promise(requestAnimationFrame)
      document.querySelector('.paper').getBoundingClientRect()
      times.push(Math.round(performance.now() - start))
      if (document.querySelector('.paper h1').textContent + '.md' !== target.textContent)
        throw Error('Late cached navigation')
    }
    return times
  })
  assert.equal(
    await page.evaluate(() => {
      window.monitor.disconnect()
      return window.doubleFrames
    }),
    0,
  )
  console.log('PASS cached switches committed by the next frame with one active row (ms)', samples.join(','))
  await page.locator('.scroll').evaluate((el) => (el.scrollTop = 760))
  await delay(100)
  const earlier = await scrollTop()
  await item(2).dblclick()
  await page.waitForSelector('#item2 input')
  await key('Escape')
  await title(1)
  await delay(150)
  assert(Math.abs((await scrollTop()) - earlier) < 1)
  assert.deepEqual(await selected(), ['item1'])
  await key('Alt+ArrowLeft')
  await title(2)
  await key('Alt+ArrowRight')
  await title(1)
  console.log('PASS double-click rename of a cached inactive document preserves reading position and history')
  await item(1).focus()
  await key('ArrowDown')
  await key('F2')
  await page.waitForSelector('#item2 input')
  await key('Escape')
  await title(1)
  await item(1).focus()
  await key('ArrowLeft')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'trip')
  await key('ArrowRight')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'item1')
  await key('Enter')
  await item(2).click({ modifiers: ['Control'] })
  assert.deepEqual(await selected(), ['item1', 'item2'])
  await title(1)
  await item(4).click({ modifiers: ['Shift'] })
  assert.deepEqual(await selected(), ['item2', 'plans', 'item3', 'item4'])
  await item(1).click()
  assert.deepEqual(await selected(), ['item1'])
  console.log('PASS keyboard parent/child, F2 without opening, Ctrl and Shift selection')
  async function assertRailFocus(rail) {
    const state = await rail.evaluate((track) => {
      const css = getComputedStyle(track)
      return {
        active: document.activeElement === track,
        outline: css.outlineStyle,
        border: css.borderWidth,
        shadow: css.boxShadow,
      }
    })
    assert.deepEqual(state, { active: true, outline: 'none', border: '0px', shadow: 'none' })
  }
  async function trackTest(label) {
    const rail = page.getByRole('scrollbar', { name: label })
    await rail.waitFor()
    const rect = await rail.boundingBox()
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height * 0.73
    await page.locator('.scroll').evaluate((el) => (el.scrollTop = 475))
    await delay(100)
    const before = await scrollTop()
    assert(before > 400)
    const color = async () => {
      await delay(165)
      return rail.evaluate((el) => getComputedStyle(el.firstElementChild, '::before').backgroundColor)
    }
    await page.mouse.move(x, y)
    const hover = await color()
    await page.mouse.down()
    const held = await color()
    assert.notEqual(held, hover)
    assert.equal(await scrollTop(), before)
    await page.mouse.move(x, y + 1)
    await page.mouse.up()
    assert.equal(await scrollTop(), before)
    await assertRailFocus(rail)
    assert.equal(await color(), hover, 'release over the rail restores grey')
    await key('PageDown')
    assert.equal(await color(), held, 'keyboard navigation shows the focus colour')
    await assertRailFocus(rail)
    assert((await scrollTop()) > before)
    await key('Home')
    assert.equal(await scrollTop(), 0)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 350, y + 26)
    await assertRailFocus(rail)
    const moved = await scrollTop()
    assert(moved > 150)
    await page.mouse.move(x - 400, y + 10)
    assert((await scrollTop()) < moved)
    await key('Escape')
    await page.mouse.up()
    assert.notEqual(await color(), held, 'Escape clears drag emphasis')
    assert.equal(await scrollTop(), 0)
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, 180)
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop > 0)
    await page.mouse.down()
    await page.mouse.move(x - 245, y + 25)
    await page.mouse.up()
    assert.notEqual(await color(), held, 'release away from the rail restores grey')
    assert((await scrollTop()) > 180)
    await key('Home')
    await delay(150)
    console.log(
      'PASS ' + label + ' no jump, focus, keyboard, wheel, relative drag off-axis, reversal and Escape',
    )
  }
  await trackTest('正文滚动条')
  const readingRail = page.locator('.preview .rail')
  await page.mouse.move(530, 175)
  await key('Shift+Tab')
  const panel = page.locator('.preview .scroll')
  assert(
    await panel.evaluate(
      (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'none',
    ),
  )
  await key('Tab')
  await assertRailFocus(readingRail)
  await delay(170)
  const thumb = () =>
    readingRail.evaluate((el) => {
      const style = getComputedStyle(el.firstElementChild, '::before')
      return {
        color: style.backgroundColor,
        width: parseFloat(style.width),
        rounded: parseFloat(style.borderRadius) > 0,
      }
    })
  const focused = await thumb()
  assert(focused.rounded && focused.width > 7)
  assert(await readingRail.evaluate((el) => el.matches(':focus-visible')))
  await page.emulateMedia({ forcedColors: 'active' })
  const forced = await thumb()
  await key('Tab')
  const idle = await thumb()
  assert.notEqual(idle.color, forced.color)
  assert(idle.width < forced.width)
  assert.notEqual(
    idle.color,
    await panel.evaluate((el) => getComputedStyle(document.documentElement).backgroundColor),
  )
  await page.emulateMedia({ forcedColors: 'none' })
  await delay(170)
  assert.notEqual((await thumb()).color, focused.color)
  const nextFocus = await page.evaluate(() => ({
    windowFocused: document.hasFocus(),
    element: document.activeElement.outerHTML.slice(0, 125),
    visible: document.activeElement.matches(':focus-visible'),
    outline: getComputedStyle(document.activeElement).outlineStyle,
  }))
  assert(
    nextFocus.windowFocused && nextFocus.visible && nextFocus.outline !== 'none',
    JSON.stringify(nextFocus),
  )
  const wordCount = page.locator('.wordCount').first()
  assert(await wordCount.evaluate((el) => el === document.activeElement))
  await key('Tab')
  const firstControl = page.locator('.top [aria-label="文档库"]')
  assert(await firstControl.evaluate((el) => el === document.activeElement))
  await key('Shift+Tab')
  assert(await wordCount.evaluate((el) => el === document.activeElement && document.hasFocus()))
  await key('Shift+Tab')
  await assertRailFocus(readingRail)
  assert(await readingRail.evaluate((el) => document.hasFocus() && el.matches(':focus-visible')))
  await key('Tab')
  assert(await wordCount.evaluate((el) => el === document.activeElement && document.hasFocus()))
  await key('Tab')
  assert(await firstControl.evaluate((el) => el === document.activeElement && document.hasFocus()))
  console.log(
    'PASS keyboard focus stays on rounded thumb, viewport unframed, forced colors visible and button focus intact',
  )
  await page.locator('.sourceToggle').click()
  await page.waitForSelector('.source .rail')
  await trackTest('编辑区滚动条')
  await page.locator('.sourceToggle').click()
  await title(1)
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.live')
  await trackTest('正文滚动条')
  await item(1).click()
  await page.waitForSelector('.live')
  await page.locator('.live p').first().click()
  await key('Home')
  await page.keyboard.insertText('清早。')
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.saves = 0
    chrome.webview.postMessage = (data) => {
      if (data.op !== 'save') return send(data)
      window.saves++
      window.releaseSave = () => {
        chrome.webview.postMessage = send
        send(data)
      }
    }
  })
  await item(0).click()
  await page.waitForFunction(() => !!window.releaseSave)
  await item(2).click()
  assert.deepEqual(await selected(), ['item2'])
  await page.evaluate(() => window.releaseSave())
  await title(2)
  assert.equal(await page.evaluate(() => window.saves), 1)
  assert.equal(fs.readFileSync(records.doc1.path, 'utf8'), article.replace('夜里下过', '清早。夜里下过'))
  await item(1).click()
  await title(1)
  assert((await page.locator('.paper p').first().innerText()).startsWith('清早。'))
  console.log(
    'PASS reselect preserves editing, delayed save written once, final target and refreshed content verified',
  )
  const button = (name) => page.getByRole('button', { name, exact: true }).first().click()
  await button('设置中心')
  await button('源码对照模式')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await key('Control+e')
  await page.waitForSelector('.writer')
  await page.locator('.sourceScroll').evaluate((el) => (el.scrollTop = 950))
  await delay(180)
  const positions = () =>
    page.locator('.sourceScroll,.preview .scroll').evaluateAll((els) => els.map((el) => el.scrollTop))
  const start = await positions()
  assert(start.length === 2 && start.every((y) => y > 0))
  for (const rail of await page.locator('.rail').all()) {
    const rect = await rail.boundingBox()
    await page.mouse.click(rect.x + 6, rect.y + rect.height * 0.76)
    await assertRailFocus(rail)
    await delay(60)
    assert.deepEqual(await positions(), start)
  }
  await key('Control+e')
  await title(1)
  console.log('PASS neither comparison column moves on a track click')

  const pending = async (i) => {
    await page.evaluate(
      (path) => {
        const send = chrome.webview.postMessage.bind(chrome.webview)
        window.resume = null
        chrome.webview.postMessage = (data) => {
          if (data.op !== 'read' || data.path !== path) return send(data)
          chrome.webview.postMessage = send
          window.resume = () =>
            new Promise((ok) => {
              const receive = (event) => {
                if (event.data.id !== data.id) return
                chrome.webview.removeEventListener('message', receive)
                requestAnimationFrame(() => ok())
              }
              chrome.webview.addEventListener('message', receive)
              send(data)
            })
        }
      },
      records['doc' + i].path,
    )
    await item(i).click()
    await page.waitForFunction(() => !!window.resume)
  }
  await button('左右分栏')
  await page.waitForSelector('.paneTitle')
  await pending(3)
  await page.locator('.pane:not(.active) .paneTitle button').first().click()
  await page.evaluate(() => window.resume())
  await page.waitForFunction(
    (name) => document.querySelector('.pane:not(.active) h1')?.textContent === name,
    titles[3],
  )
  assert.equal(await page.locator('.active h1').innerText(), titles[1])
  assert.deepEqual(await selected(), ['item1'])
  await pending(4)
  await page.locator('.pane.active .closePane').click()
  await page.waitForSelector('.paneTitle', { state: 'detached' })
  await page.evaluate(() => window.resume())
  await title(3)
  assert.deepEqual(await selected(), ['item3'])
  console.log('PASS delayed read stays with its own pane, closing a waiting pane cancels navigation')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
