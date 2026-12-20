import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'saving-'))
const journal = path.join(dir, '湖边手记.md')
const route = path.join(dir, '步行路线.md')
const text = '下过一夜雨，石阶上还有些积水。'
const original = [
  '# 湖边手记',
  text,
  '## 从栈桥出发',
  '从桥头向东走，沿岸的芦苇已经长得比人高了。绕过一道弯，远处的白塔才露出塔尖。',
  '## 途中的声音',
  '木桨划水的声音很近，隔着一片杉林，偶尔还能听见自行车的铃声。',
  '## 归途',
  '回来时，在门口的书店买了一张明信片。',
].join('\n\n')
fs.writeFileSync(journal, original)
fs.writeFileSync(
  route,
  [
    '# 步行路线',
    '从南门进公园，沿东岸步道走到白塔，再从林间小径返回。全程约 4.5 公里。',
    '## 沿途停留',
    '| 地点 | 时间 | 观察记录 |\n| --- | --- | --- |\n| 栈桥 | 07:30 | 水面倒影 |\n| 杉林 | 08:10 | 林间光线 |\n| 白塔 | 08:40 | 湖畔远景 |',
    '## 随身物品',
    '- 水和轻便雨衣\n- 一本口袋速写本\n- 铅笔与相机',
  ].join('\n\n'),
)
const { page, quit, errors, shot } = await launch([journal], path.basename(dir) + '/data')
const disk = () => fs.readFileSync(journal, 'utf8')
const title = (state) => page.waitForSelector('.filename[data-save-state="' + state + '"]', { timeout: 6000 })
const button = (name) => page.getByRole('button', { name, exact: true }).first().click()
try {
  await page.setViewportSize({ width: 1440, height: 820 })
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.live')
  await page.keyboard.press('End')
  // Delay only this save request. Both writes go through the normal disk host.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (data) => {
      if (data.op !== 'save') return send(data)
      chrome.webview.postMessage = send
      window.releaseSave = () => send(data)
    }
  })
  const one = '风很轻。',
    two = '树影在水面上晃。'
  await page.keyboard.insertText(one)
  await page.keyboard.press('Control+s')
  await title('saving')
  await page.keyboard.insertText(two)
  assert.equal(await page.locator('.filename .saveDot').count(), 1)
  assert.equal(disk(), original)
  await page.evaluate(() => window.releaseSave())
  await title('unsaved')
  assert.equal(disk(), original.replace(text, text + one))
  await shot('saving-more')
  await title('saved')
  assert.equal(disk(), original.replace(text, text + one + two))
  assert.equal(await page.locator('.saveDot').count(), 0)
  console.log('PASS changes during pending save retain the dot until automatic save writes the latest text')

  await page.keyboard.press('Control+e')
  await page.waitForSelector('.read')
  await button('左右分栏')
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    route,
  )
  await page.waitForSelector('.active table')
  await page.locator('.active .paneTitle [aria-label="章节大纲"]').click()
  const journalPane = page.locator('.pane').filter({ hasText: '从栈桥出发' })
  const routePane = page.locator('.pane').filter({ hasText: '沿途停留' })
  // The paragraph wraps in a split. Target its first visual line explicitly.
  await journalPane
    .locator('p')
    .first()
    .dblclick({ position: { x: 8, y: 12 } })
  await page.waitForSelector('.live')
  await page.keyboard.press('Home')
  await page.keyboard.insertText('远处起了薄雾。')
  await page.evaluate(() => {
    window.dragTrace = []
    for (const type of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
      'blur',
      'resize',
      'focus',
    ]) {
      window.addEventListener(
        type,
        (e) =>
          window.dragTrace.push([
            type,
            Math.round(performance.now()),
            e.clientX,
            e.clientY,
            !!document.querySelector('[data-lifted]'),
            !!document.querySelector('[data-exchange]'),
          ]),
        true,
      )
    }
  })
  const start = await journalPane.locator('.paneTab').boundingBox()
  const end = await routePane.boundingBox()
  await page.mouse.move(start.x + start.width * 0.8, start.y + 15)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width * 0.15, end.y + 52, { steps: 6 })
  await page.waitForSelector('.pane[data-exchange]')
  // Finish the gesture before taking a screenshot. In a real desktop
  // session the physical pointer can release WebView's capture while the
  // screenshot helper is waiting. paneMotion covers that path separately.
  await page.mouse.up()
  await page.waitForSelector('[data-settling]', { state: 'detached' })
  const journalX = (await journalPane.boundingBox()).x,
    routeX = (await routePane.boundingBox()).x
  if (journalX <= routeX)
    console.error('Unexpected drag result', {
      journalX,
      routeX,
      trace: await page.evaluate(() => window.dragTrace),
    })
  assert(journalX > routeX)
  assert.equal(await journalPane.locator('.outline').count(), 1)
  assert.equal(await routePane.locator('.outline').count(), 0)
  await shot('panes-exchanged')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.saveDot', { state: 'detached' })
  assert.equal(disk(), original.replace(text, '远处起了薄雾。' + text + one + two))
  assert.deepEqual(errors, [])
  console.log('PASS exchange different documents with one outline hidden, then save into the correct file')
} finally {
  await quit()
}
