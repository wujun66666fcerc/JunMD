import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.join(root, 'motion-paper-'))
const f = path.join(dir, '城南步行手册 · 从老街到湖畔.md')
const places = ['石拱桥', '茶铺', '书店', '钟楼', '邮局', '渡口', '陶艺馆', '老车站', '西堤', '南山']
const intro = [
  '# 城南步行手册',
  '从城南老街出发，穿过小巷和早市，最后沿着湖岸走到渡口。适合周末清晨花半天慢慢走完。',
  '## 出门前',
  '带好水和雨伞，留一页空白给沿途遇到的小店和老建筑。',
  '| 路段 | 步行时间 | 途中停留 |\n| --- | --- | --- |\n| 老街 | 25 分钟 | 拱桥和早市 |\n| 湖畔 | 40 分钟 | 杉林和渡口 |',
]
const pages = Array.from({ length: 255 }, (_, i) =>
  [
    '## 第 ' + (i + 1) + ' 站 · ' + places[i % 10],
    '清早的石板路上还留着昨夜的雨水。沿小路往前走，路口有一家刚开门的书店。',
    '拐过石墙就能看到河岸。树梢有鸟鸣，一条小船从桥洞里慢慢驶出来。',
    '### 步行提示',
    '绕过北面的长廊，沿河岸继续往东，在第二个路口转弯。',
    '- 留意石阶边上的青苔\n- 经过小巷时注意来往的自行车\n- 在树荫下稍作休息',
  ].join('\n\n'),
)
const orig = intro.concat(pages).join('\n\n')
fs.writeFileSync(f, orig)
const { page, shot, delay, quit, errors } = await launch([f], path.basename(dir) + '/data')
try {
  page.setDefaultTimeout(10000)
  await page.setViewportSize({ width: 1680, height: 886 })
  const btn = (n) => page.getByRole('button', { name: n, exact: true }).first().click()
  await page.waitForSelector('.paper')
  await btn('阅读偏好')
  await btn('羊皮纸')
  await page.keyboard.press('Escape')
  await btn('上下分栏')
  await page.locator('.paneTab').first().click()
  await btn('左右分栏')
  const panes = page.locator('.pane')
  const tab = panes.first().locator('.paneTab')
  await tab.click()
  await panes
    .first()
    .locator('.scroll')
    .evaluate((n) => (n.scrollTop = 1040))
  await panes
    .last()
    .locator('.scroll')
    .evaluate((n) => (n.scrollTop = 1760))
  await delay(400)
  const pos = await tab.boundingBox()
  const a = await panes.first().boundingBox()
  const x = pos.x + pos.width * 0.84,
    y = pos.y + 14
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 15, y + 4)
  await page.waitForSelector('[data-lifted]')
  await delay(100)
  await page.evaluate(() => {
    window.framesMeasured = []
    window.long = []
    window.observer = new PerformanceObserver((list) =>
      window.long.push(...list.getEntries().map((e) => e.duration)),
    )
    window.observer.observe({ entryTypes: ['longtask'] })
    const tick = (t) => {
      window.framesMeasured.push(t)
      window.tick = requestAnimationFrame(tick)
    }
    window.tick = requestAnimationFrame(tick)
  })
  for (let index = 0; index < 3; index++) {
    await page.mouse.move(x + 480, y + 108, { steps: 26 })
    await page.mouse.move(x + 85, y + 70, { steps: 26 })
  }
  await page.mouse.move(x + 448, y + 105, { steps: 20 })
  console.log(
    await page.evaluate(() => {
      cancelAnimationFrame(window.tick)
      window.observer.disconnect()
      const rows = window.framesMeasured
        .slice(1)
        .map((t, i) => t - window.framesMeasured[i])
        .sort((a, b) => a - b)
      return {
        samples: rows.length,
        median: rows[Math.floor(rows.length * 0.5)],
        p95: rows[Math.floor(rows.length * 0.95)],
        max: rows.at(-1),
        longTasks: window.long,
        words: document.querySelector('.wordCount').innerText,
      }
    }),
  )
  await shot('whole-page')
  await page.mouse.up()
  await page.waitForSelector('[data-settling]', { state: 'detached' })
  assert((await panes.first().boundingBox()).x > a.x + 500)
  assert.equal(
    await panes
      .first()
      .locator('.scroll')
      .evaluate((n) => n.scrollTop),
    1040,
  )
  assert.equal(fs.readFileSync(f, 'utf8'), orig)
  assert.deepEqual(errors, [])
  console.log('PASS paper theme and linked outline, split drag and exact source')
} finally {
  await quit()
}
