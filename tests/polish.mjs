import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'polish-'))
const long = '2026年12月 · 山间旅行-564f2c587f65e208a130242b34338872_1440w'
const background = path.join(dir, long + '.png')
const screenshots = path.join(dir, '屏幕截取与本地图片资料备份'.repeat(5))
const file = path.join(dir, long + '.md')
fs.mkdirSync(screenshots)
fs.writeFileSync(
  background,
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  ),
)
fs.writeFileSync(
  file,
  '# ' +
    long +
    '\n\n段落\n\n## ' +
    long +
    '\n\n### ' +
    long +
    '\n\n#### ' +
    long +
    '\n\n##### ' +
    long +
    '\n\n###### ' +
    long +
    '\n\n' +
    '段落。\n\n'.repeat(45),
)
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)
const workspace = path.join(profile, 'workspace.json')
let children = []
for (let i = 0; i < 8; i++) children = [{ name: '分类' + i + long, id: 'group' + i, children }]
fs.writeFileSync(
  workspace,
  JSON.stringify({ version: 1, tree: children, prefs: { picture: background }, screenshots, width: 115 }),
)
const { page, quit, delay, errors, shot } = await launch([file], path.relative(root, profile))
try {
  await page.waitForSelector('.paper.read h1')
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const cdp = await page.context().newCDPSession(page)
  const size = async (width, height, deviceScaleFactor = 1) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
    await page.waitForFunction(
      ([w, h, r]) => innerWidth === w && innerHeight === h && Math.abs(devicePixelRatio - r) < 0.01,
      [width, height, deviceScaleFactor],
    )
    await delay(120)
  }
  const key = async (name) => {
    await page.keyboard.press(name)
    await delay(50)
  }
  const hit = async (selector) => {
    const metrics = await page.locator(selector).evaluateAll((els) =>
      els.map((el) => {
        const b = el.getBoundingClientRect()
        const inside = b.left >= 0 && b.right <= innerWidth + 1 && b.top >= 0 && b.bottom <= innerHeight + 1
        const shown = [0.18, 0.5, 0.82].every((v) =>
          el.contains(document.elementFromPoint(b.left + b.width * v, b.top + b.height / 2)),
        )
        return [el.getAttribute('aria-label') || el.className, inside && shown, b.width, b.x, b.y]
      }),
    )
    assert(metrics.length, selector)
    assert(
      metrics.every((m) => m[1]),
      JSON.stringify(metrics),
    )
  }
  const noOverflow = async (selector) => {
    const widths = await page
      .locator(selector)
      .evaluateAll((els) => els.map((el) => [el.className, el.clientWidth, el.scrollWidth]))
    assert(widths.length > 0 && widths.every(([, w, n]) => w > 0 && n - w <= 1), JSON.stringify(widths))
  }
  const prefs = page.locator('.preferences')
  const bottom = async () => prefs.evaluate((n) => (n.scrollTop = n.scrollHeight))
  const top = async () => prefs.evaluate((n) => (n.scrollTop = 0))
  const openSettings = async () => {
    await btn('阅读偏好').click()
    await prefs.waitFor()
  }
  await size(1200, 780, 1.25)
  await openSettings()
  const pick = prefs.locator('.pathPick')
  assert.equal(await pick.first().getAttribute('title'), background)
  assert.equal(await pick.count(), 1)
  assert.equal(await prefs.locator('.writingPreference').count(), 0)
  assert.equal(await prefs.locator('.pathValue').first().textContent(), path.basename(background))
  assert.equal(await prefs.locator('.pathValue').first().locator('span').last().textContent(), '1440w.png')
  await hit('.bgDrop button,.preferences header button,.filename svg')
  await noOverflow('.bgDrop,.preferences,.pathPick')
  await prefs.screenshot({ path: path.join(root, 'polish-settings.png') })
  for (const [w, h, dpi, theme] of [
    [1200, 780, 1.25, '浅绿'],
    [940, 570, 1.5, '暖黄'],
    [720, 420, 2, '羊皮纸'],
    [720, 420, 1, '深色'],
    [720, 420, 1.25, '浅色'],
  ]) {
    await size(w, h, dpi)
    await top()
    await btn(theme).click()
    assert.equal(await btn(theme).getAttribute('aria-pressed'), 'true')
    await hit('.themes button,.top button:not(:disabled):not(.narrowMore)')
    await bottom()
    await hit('.bgDrop button,.preferences header button,.filename svg')
    await noOverflow('.top,.bgDrop,.preferences,.themes,.sliderRow,.pathPick')
    const sliders = await prefs
      .locator('[type=range]')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))
    assert.equal(new Set(sliders).size, 1)
    if (theme === '深色') await shot('polish-dark')
  }
  console.log('PASS five themes, 100/125/150/200 percent emulated scale, sticky header and visible actions')
  await pick.first().focus()
  await key('Tab')
  await key('Shift+Tab')
  assert.equal(await prefs.locator('.pathDetail:visible').textContent(), background)
  await bottom()
  await btn('清除背景').click()
  assert.equal(await prefs.locator('[aria-label="背景透明度"]').count(), 0)
  assert.equal(await prefs.locator('.bgDrop .btn').count(), 0)
  await prefs.locator('header [aria-label="关闭"]').click()
  await btn('设置中心').click()
  const center = page.getByRole('dialog', { name: '设置中心' })
  const dirPick = center.locator('.pathPick')
  await dirPick.waitFor()
  await hit('.writingPreference button')
  // The icon controls above the screenshot directory take a second
  // screenful in this 420px-high scrolling dialog.
  await dirPick.scrollIntoViewIfNeeded()
  await hit('dialog .bgDrop button')
  await noOverflow('dialog,.bgDrop,.pathPick')
  assert.equal(await dirPick.getAttribute('title'), screenshots)
  await dirPick.focus()
  await key('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '移除截图目录')
  await key('Space')
  assert.equal(await center.locator('.bgDrop .btn').count(), 0)
  assert.equal(
    await page.evaluate(() => document.activeElement.getAttribute('aria-label')),
    '添加截图工具保存目录',
  )
  await center.locator('header [aria-label="关闭"]').click()
  await delay(500)
  const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
  assert(!state.prefs.picture && !state.screenshots)
  assert(fs.existsSync(background) && fs.existsSync(screenshots))
  console.log(
    'PASS mouse clear, keyboard remove, full path disclosure, focus restoration and saved settings, originals retained',
  )
  const filename = page.locator('.filename')
  await filename.focus()
  await key('Enter')
  const menu = page.locator('.menu')
  await menu.waitFor()
  const box = await filename.boundingBox()
  assert((await menu.boundingBox()).y >= box.y + box.height - 1)
  assert.equal(await menu.locator('button:focus').innerText(), '编辑文档标签')
  await key('ArrowDown')
  assert.equal(await menu.locator('button:focus').innerText(), '在文件资源管理器中打开')
  await key('End')
  assert.equal(await menu.locator('button:focus').evaluate((el) => el.firstChild.textContent), '关闭文档')
  const lastItem = await menu.locator('button:focus').boundingBox()
  assert(lastItem.y + lastItem.height <= (await menu.boundingBox()).y + (await menu.boundingBox()).height)
  await key('Escape')
  assert(await filename.evaluate((el) => el === document.activeElement))
  await size(1160, 790)
  await btn('搜索').click()
  await size(720, 420)
  await hit('.menu button')
  await key('Escape')
  console.log('PASS long title chevron, menu anchored to keyboard trigger, arrows, Escape, viewport resize')
  const original = fs.readFileSync(file, 'utf8')
  await size(1180, 740)
  await btn('源码').click()
  await page.locator('.writer').waitFor()
  await key('Control+f')
  const rawQuery = page.locator('.find input').first()
  await rawQuery.fill('山间')
  await delay(350)
  assert(await rawQuery.evaluate((el) => el === document.activeElement))
  await page.keyboard.insertText('旅行')
  await delay(400)
  assert.equal(await rawQuery.inputValue(), '山间旅行')
  await key('Enter')
  assert.equal(
    await page.evaluate(() => Array.from(CSS.highlights.get('source-match'))[0].toString()),
    '山间旅行',
  )
  assert(await rawQuery.evaluate((el) => el === document.activeElement))
  assert.equal(await page.locator('.writer').inputValue(), original)
  await shot('polish-source')
  await key('Escape')
  assert.equal(await page.evaluate(() => CSS.highlights.has('source-match')), false)
  await btn('源码').click()
  await page.locator('.paper.read').waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  console.log(
    'PASS raw find, pause, more typing, navigate and exit without changing focus, selection or file',
  )
  await size(720, 420)
  await page.keyboard.press('Control+Shift+f')
  await page.locator('.results button').first().waitFor()
  await noOverflow('.global,.filters,.results,.results button')
  assert((await page.locator('.results button').first().getAttribute('title')).includes(file))
  await key('Escape')
  await noOverflow('.tree,.headings')
  const deep = page.locator('.treeRow').last()
  await deep.hover()
  await hit('.treeRow:last-child .hover')
  await size(1160, 790)
  const paragraph = page.locator('.paper p').first()
  await paragraph.evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await btn('荧光笔').click()
  await paragraph.locator('mark.highlight').first().click()
  await page.locator('.bubble textarea').fill('测试批注')
  await size(720, 420)
  await hit('.bubble button')
  await btn('完成').click()
  await btn('私人笔记').click()
  assert.match(await page.locator('.notelist').innerText(), /测试批注/)
  await page.locator('.notelist header').getByRole('button', { name: '关闭' }).click()
  console.log('PASS search disclosure, nested library width, note editor resize, memo preserved')
  await btn('左右分栏').click()
  await btn('左右分栏').click()
  await page.waitForFunction(
    () => document.querySelectorAll('.pane').length === 3 && !document.querySelector('.active .outline'),
  )
  const outline = page.locator('.active .paneTitle [aria-label="章节大纲"]')
  await outline.click()
  await page.locator('.active .transient').waitFor()
  await hit('.transient header button,.transient .heading:first-child button')
  await page.locator('.active .transient .heading button').last().click()
  assert.equal(await page.locator('.active .outline').count(), 0)
  await size(1840, 840)
  await page.locator('.active .outline:not(.transient)').waitFor()
  await size(720, 420)
  await key('Control+h')
  const query = page.locator('.find input').first()
  const replacement = page.locator('.find input').last()
  await query.fill('段落')
  await delay(200)
  await replacement.fill('替换文本')
  await noOverflow('.find')
  await hit('.find button,.find input,.active .paneTitle button')
  await shot('polish-split')
  await key('Escape')
  assert.equal(await page.locator('.find').count(), 0)
  await key('Control+f')
  await key('Control+h')
  assert.equal(await page.locator('.find input').count(), 2)
  await btn('关闭查找').click()
  console.log(
    'PASS three narrow panes, temporary outline, return to docked outline, accessible find and replace',
  )
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
