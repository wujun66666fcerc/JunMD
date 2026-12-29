import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'panes-'))
const profile = path.basename(dir) + '/data'
const a = path.join(dir, '文档甲-很长的文件名-'.repeat(4) + '.md')
const b = path.join(dir, '文档乙.md')
const original = '# 甲\n\n你好 JunMD 123\n\n' + '## 章节\n\n内容\n\n'.repeat(60)
fs.writeFileSync(a, original)
fs.writeFileSync(b, '# 乙\n\n换个文档')
const { page, delay, shot, errors, quit } = await launch([a], profile)
const panes = page.locator('.pane')
// In this fixture the right half is split vertically. Read actual screen order.
const ids = () =>
  panes.evaluateAll((nodes) =>
    nodes
      .map((n) => ({ id: n.dataset.pane, box: n.getBoundingClientRect() }))
      .sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y)
      .map((n) => n.id),
  )
const dots = page.locator('.saveDot')
const counts = () => page.locator('.wordCount').allInnerTexts()
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
const saved = () => page.waitForFunction(() => !document.querySelector('.saveDot'))
const drag = async (source, target, cancel = false) => {
  const start = await source.boundingBox(),
    end = await target.boundingBox()
  const sourcePane = source.locator('xpath=ancestor::div[@data-pane]')
  const original = await sourcePane.boundingBox()
  await page.mouse.move(start.x + 12, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 9 })
  if (cancel) {
    await page.waitForSelector('[data-lifted] .paper')
    const preview = await sourcePane.boundingBox()
    assert.deepEqual(preview, original)
    assert.equal(await page.locator('.paneDragTitle').count(), 1)
    assert.equal(await page.locator('[data-exchange]').count(), 1)
  }
  if (cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForSelector('[data-settling]', { state: 'detached' })
  assert.equal(await page.locator('.menu,.tabPreview,[data-exchange],[data-lifted],body.dragging').count(), 0)
}
const tab = (i) => panes.nth(i).locator('.paneTab')
let order
try {
  await page.setViewportSize({ width: 1250, height: 720 })
  await page.waitForSelector('.paper.read')
  assert.deepEqual(await counts(), ['245 字'])
  assert.equal(await page.locator('.status,.saveDot').count(), 0)
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.live')
  await page.keyboard.press('End')
  await page.keyboard.insertText('新增')
  await page.waitForSelector('.filename .saveDot')
  assert.deepEqual(await counts(), ['247 字'])
  await page.keyboard.press('Control+z')
  await saved()
  assert.deepEqual(await counts(), ['245 字'])
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.read')
  console.log('PASS single title dot, live count, undo to saved state')

  await click('左右分栏')
  await tab(1).waitFor()
  const [first, second] = await ids()
  await panes.nth(0).locator('.outline [aria-label="切换停靠侧"]').click()
  await panes
    .nth(0)
    .locator('.scroll')
    .evaluate((el) => (el.scrollTop = 900))
  await delay(120)
  await drag(tab(1), panes.nth(0), true)
  assert.deepEqual(await ids(), [first, second])
  await drag(tab(1), page.locator('.top'))
  assert.deepEqual(await ids(), [first, second])
  await drag(tab(0), panes.nth(1).locator('.outline'))
  assert.deepEqual(await ids(), [second, first])
  assert.equal(await page.locator('[data-pane="' + first + '"] .outline.left').count(), 1)
  assert.equal(await page.locator('[data-pane="' + first + '"] .scroll').evaluate((el) => el.scrollTop), 900)
  assert.equal(await page.locator('[data-pane="' + second + '"] .scroll').evaluate((el) => el.scrollTop), 0)
  await tab(1).click()
  assert.equal(await tab(1).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.menu').count(), 0)
  await panes.nth(1).locator('[aria-label="分区菜单"]').click()
  await page.waitForSelector('.menu')
  await page.keyboard.press('Escape')
  console.log('PASS same document, independent scroll and outline, cancel and ordinary tab click')
  await click('源码')
  const writer = page.locator('.writer')
  await writer.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('新')
  await page.waitForSelector('.paneTab .saveDot')
  assert.equal(await dots.count(), 2)
  assert.equal(await page.locator('.filename .saveDot').count(), 0)
  assert.deepEqual(await counts(), ['246 字', '246 字'])
  const caret = await writer.evaluate((el) => el.selectionStart)
  await drag(tab(1), panes.nth(0))
  assert.deepEqual(await ids(), [first, second])
  assert.deepEqual(await writer.evaluate((el) => [el === document.activeElement, el.selectionStart]), [
    true,
    caret,
  ])
  await page.keyboard.press('Control+s')
  await saved()
  assert.equal(fs.readFileSync(a, 'utf8'), original + '新')
  console.log('PASS shared dirty state, raw editor selection and saved bytes after exchange')
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    b,
  )
  await page.locator('.active .read h1').waitFor()
  assert.deepEqual(await counts(), ['246 字', '5 字'])
  await click('上下分栏')
  await tab(2).waitFor()
  const third = (await ids())[2]
  await drag(tab(1), panes.nth(2))
  assert.deepEqual(await ids(), [first, third, second])
  const widths = () => panes.evaluateAll((nodes) => nodes.map((n) => [n.clientWidth, n.clientHeight]))
  const divider = await page.locator('.split > i.column').boundingBox()
  const sizes = await widths()
  await page.mouse.move(divider.x + 30, divider.y)
  await page.mouse.down()
  await page.mouse.move(divider.x + 30, divider.y + 50, { steps: 4 })
  await page.mouse.up()
  const resized = await widths()
  assert.equal(resized[2][1] - sizes[2][1], 50)
  const body = panes.nth(0).locator('.paper p').first()
  await body.dblclick()
  await page.waitForSelector('.live')
  await page.keyboard.press('End')
  await page.keyboard.insertText('修改')
  await page.waitForSelector('.paneTab .saveDot')
  assert.equal(await dots.count(), 1)
  assert(
    await dots.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return r.width >= 6 && r.height === r.width && document.elementFromPoint(r.x + 3, r.y + 3) === el
    }),
  )
  await drag(tab(0), panes.nth(1))
  order = [second, third, first]
  assert.deepEqual(await ids(), order)
  assert.deepEqual(await widths(), [resized[1], resized[0], resized[2]])
  assert.equal(await page.locator('.active .outline.left').count(), 1)
  assert.equal(await page.locator('.active .saveDot').count(), 1)
  assert.equal(await page.locator('.active .wordCount').innerText(), '248 字')
  await page.keyboard.insertText('后')
  await shot('panes-nested')
  await page.keyboard.press('Control+e')
  await saved()
  const edited = original.replace('123', '123修改后') + '新'
  assert.equal(fs.readFileSync(a, 'utf8'), edited)
  console.log(
    'PASS vertical, resized and cross-level exchange keeps editor, outline, caret and separate counts',
  )
  fs.chmodSync(a, 0o444)
  await body.dblclick()
  await page.waitForSelector('.live')
  await page.keyboard.press('End')
  await page.keyboard.insertText('只读')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.active .problem')
  assert.equal(await dots.count(), 1)
  assert.equal(fs.readFileSync(a, 'utf8'), edited)
  fs.chmodSync(a, 0o666)
  await click('重试')
  await saved()
  assert.equal(fs.readFileSync(a, 'utf8'), edited.replace('修改后', '修改后只读'))
  console.log('PASS read-only write failure retains dot, retry clears after disk write')
  await delay(800)
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('pane-failure')
  throw e
} finally {
  fs.chmodSync(a, 0o666)
  await quit()
}
const again = await launch([], profile)
try {
  const p = again.page
  await p.setViewportSize({ width: 1250, height: 720 })
  await p.waitForSelector('.pane.active .paper')
  assert.deepEqual(await p.locator('.pane').evaluateAll((nodes) => nodes.map((n) => n.dataset.pane)), order)
  assert.equal(await p.locator('.active .outline.left').count(), 1)
  assert.equal(await p.locator('.active .wordCount').innerText(), '251 字')
  await p.keyboard.press('Control+n')
  await p.waitForSelector('.active .live:focus')
  assert.equal(await p.locator('.active .saveDot').count(), 0)
  assert.equal(await p.locator('.active .wordCount').innerText(), '0 字')
  await p.keyboard.insertText('新稿')
  await p.waitForSelector('.active .saveDot')
  await p.setViewportSize({ width: 720, height: 460 })
  for (let i = 0; i < 2; i++)
    await p.locator('.pane:has(.paneTab[data-save-state="saved"]) [aria-label="关闭分区"]').first().click()
  await p.waitForSelector('.filename .saveDot')
  assert.equal(await p.locator('.paneTitle').count(), 0)
  assert.equal(await p.locator('.saveDot').count(), 1)
  assert.deepEqual(again.errors, [])
  console.log('PASS persisted exchanged layout and save dot after editing a new document')
} finally {
  await again.quit()
}
