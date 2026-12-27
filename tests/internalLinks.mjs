import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
const dir = fs.mkdtempSync(path.join(root, 'links-'))
const a = path.join(dir, '起点.md'),
  b = path.join(dir, '手册 #1.md'),
  c = path.join(dir, '指南.md'),
  other = path.join(dir, 'archive', '指南.md')
fs.mkdirSync(path.dirname(other))
const space = '内容段落\n\n'.repeat(32)
const original = [
  '# 项目笔记',
  '[本文末章](#结束语) · [第二个同名标题](#同名-1) · [失效](#无此标题)',
  '[[指南#细节|去指南]] · [跨篇](<手册 %231.md#用法>)',
  '选择这里',
  '~~~js\nconsole.log(42)\n~~~',
  space,
  '## 同名',
  space,
  '## 同名',
  space,
  '## 结束语',
  space,
].join('\n\n')
fs.writeFileSync(a, original)
fs.writeFileSync(b, ['# 参考手册', space, '## 用法', space].join('\n\n'))
fs.writeFileSync(c, ['# 本地指南', space, '## 细节', space].join('\n\n'))
fs.writeFileSync(other, '# 不应跳到这个同名文档')
const { page, quit, errors, delay, shot } = await launch([other, b, a], path.basename(dir) + '/data')
const back = page.locator('.top [aria-label=后退]'),
  forward = page.locator('.top [aria-label=前进]')
const click = async (text) => {
  await page.locator('.paper a').filter({ hasText: text }).first().click()
  await delay(180)
}
const rail = page.locator('.active .scroll')
const scroll = () => rail.evaluate((el) => el.scrollTop)
const heading = async (text, index = 0) => {
  const t = page.locator('.active h2').filter({ hasText: text }).nth(index)
  await t.waitFor()
  await delay(130)
  const distance = (await t.boundingBox()).y - (await rail.boundingBox()).y
  assert.ok(Math.abs(distance - 40) < 2, text + ' offset ' + distance)
}
const atStart = async () => {
  await page.locator('h1').filter({ hasText: '项目笔记' }).first().waitFor()
  await delay(160)
  assert.ok((await scroll()) < 1)
}
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(80)
}
const tip = page.locator('.controlHint:popover-open')
try {
  await page.setViewportSize({ width: 1390, height: 880 })
  await atStart()
  const times = []
  for (const [el, text] of [
    [back, '后退'],
    [forward, '前进'],
    [page.locator('.top [aria-label=阅读偏好]'), '阅读偏好'],
    [page.locator('.codeActions .copyIcon'), '复制代码'],
  ]) {
    await el.hover()
    const t = Date.now()
    await tip.waitFor({ timeout: 800 })
    times.push(Date.now() - t)
    assert.ok((await tip.innerText()).includes(text))
    const r = await tip.boundingBox()
    assert.ok(r.x > 0 && r.y > 0 && r.x + r.width < 1390 && r.y + r.height < 880)
  }
  await page.mouse.move(2, 2)
  await tip.waitFor({ state: 'hidden' })
  console.log('PASS tooltip label, disabled state, switching icons, dismissal; observed ms', times)
  await click('本文末章')
  await heading('结束语')
  const end = await scroll()
  await back.click()
  await atStart()
  await click('失效')
  assert.ok(await forward.isEnabled())
  await forward.click()
  await heading('结束语')
  assert.ok(Math.abs((await scroll()) - end) < 1)
  assert.ok(await forward.isDisabled())
  await key('Alt+ArrowLeft')
  await atStart()
  await click('第二个同名标题')
  await heading('同名', 1)
  await back.click()
  await atStart()
  await click('去指南')
  await heading('细节')
  assert.equal(await page.locator('h1').innerText(), '本地指南')
  assert.deepEqual(
    await page.locator('.treeRow[aria-selected=true]').evaluateAll((rows) => rows.map((row) => row.title)),
    [c],
    'Wiki 链接打开同名的本地文件后，文档树应选中正确的路径',
  )
  assert.equal(await page.locator('.treeRow.leaf').first().getAttribute('title'), c)
  await back.click()
  await atStart()
  await click('跨篇')
  await heading('用法')
  await back.click()
  await atStart()
  await key('Alt+ArrowRight')
  await heading('用法')
  assert.equal(await page.locator('.treeRow[aria-selected=true]').getAttribute('title'), b)
  assert.equal(await page.locator('.treeRow.leaf').count(), 4)
  await back.click()
  await atStart()
  console.log(
    'PASS same page, dead link preserves future, repeated headings, Wiki local priority, encoded path, history',
  )
  // Resolve the first file after a more recent in-page click has already won.
  await page.evaluate(() => {
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'exists') return post(msg)
      chrome.webview.postMessage = post
      window.lateLookup = () => post(msg)
    }
    const anchors = [...document.querySelectorAll('.paper a')]
    anchors.find((a) => a.textContent === '跨篇').click()
    anchors.find((a) => a.textContent === '本文末章').click()
  })
  await heading('结束语')
  await page.evaluate(() => window.lateLookup())
  await delay(180)
  await heading('结束语')
  await back.click()
  await atStart()
  console.log('PASS late path lookup cannot displace newer navigation')
  await page.locator('p').getByText('选择这里', { exact: true }).first().dblclick()
  await page.locator('.live').waitFor()
  await key('End')
  await page.locator('.insertPin > button').click()
  await page.locator('.insertLink').click()
  const search = page.getByRole('combobox', { name: '搜索章节或文档' })
  await search.waitFor()
  await shot('internal-link-picker')
  await search.fill('同名')
  assert.deepEqual(await page.locator('.linkResults button small').allTextContents(), [
    '第 1 处 · 项目笔记',
    '第 2 处 · 项目笔记',
  ])
  await key('ArrowDown')
  await key('Enter')
  await page.locator('.live a[data-href$="-1"]').nth(1).waitFor()
  await key('Control+z')
  assert.equal(await page.locator('.live a[data-href$="-1"]').count(), 1)
  console.log('PASS insert repeated heading from + and undo')
  await page
    .locator('.live p')
    .filter({ hasText: '选择这里' })
    .evaluate((el) => {
      const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      getSelection().setBaseAndExtent(node, 0, node, 4)
    })
  await key('Control+k')
  await search.fill('手册')
  await shot('internal-links')
  await key('Enter')
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
  assert.equal(
    fs.readFileSync(a, 'utf8').replaceAll('\r\n', '\n'),
    original.replace('选择这里', '[选择这里](<手册 %231.md>)'),
  )
  await page
    .locator('.live a')
    .filter({ hasText: '选择这里' })
    .click({ modifiers: ['Control'] })
  await page.locator('h1').filter({ hasText: '参考手册' }).waitFor()
  await delay(180)
  assert.ok((await scroll()) < 1)
  await back.click()
  await atStart()
  await page.locator('.paper.live').waitFor()
  await key('Control+e')
  await page.locator('.paper.read').waitFor()
  await page.locator('.top [aria-label="左右分栏"]').click()
  await page.locator('.pane').nth(1).waitFor()
  assert.ok(await back.isDisabled())
  await page.locator('.active .paper a').filter({ hasText: '本文末章' }).click()
  await heading('结束语')
  await back.click()
  await delay(160)
  assert.ok((await scroll()) < 1)
  assert.ok(await back.isDisabled())
  assert.ok(await forward.isEnabled())
  assert.ok((await page.locator('.pane:not(.active) .scroll').evaluate((el) => el.scrollTop)) < 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS insert link over selection, saved relative link, edit Ctrl+click, independent back/forward per split',
  )
} finally {
  await quit()
}
