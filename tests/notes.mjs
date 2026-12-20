import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'notes-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '摘录.md')
const original =
  '\ufeff# 阅读记录\r\n\r\n一段**加粗**和 `代码`。\r\n\r\n另一段文字。\r\n\r\n![图|90](图.svg)\r\n'
fs.copyFileSync('tests/sample.svg', path.join(dir, '图.svg'))
fs.writeFileSync(file, original)
let app = await launch([file], profile)
let page = app.page
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const bubble = () => page.locator('.bubble')
const tag = () => bubble().getByLabel('笔记标签', { exact: true })
const choose = async (i, action) => {
  await page
    .locator('.paper p')
    .nth(i)
    .evaluate((el) => {
      const range = new Range()
      range.selectNodeContents(el)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  const tools = page.locator('.annotator')
  await tools.waitFor()
  assert.equal(await btn('写心得', tools).count(), 1, '首次选中应能直接写心得')
  if (action) await btn(action, tools).click()
}
try {
  await page.locator('.paper.read').waitFor()
  const line = await page
    .locator('.paper p')
    .nth(1)
    .evaluate((el) => {
      const range = new Range()
      range.selectNodeContents(el)
      const { left, right, top, height } = range.getBoundingClientRect()
      return { left, right, y: top + height / 2 }
    })
  await page.mouse.move(line.left + 1, line.y)
  await page.mouse.down()
  await page.mouse.move(line.right - 1, line.y, { steps: 10 })
  await page.mouse.up()
  await btn('写心得', page.locator('.annotator')).waitFor()
  assert.equal(await page.evaluate(() => getSelection().toString()), '另一段文字。')
  await app.shot('note-entry')
  await page.locator('.annotator').screenshot({ path: path.join(root, 'note-toolbar.png') })
  await btn('薄荷').click()
  const start = performance.now()
  await btn('写心得').click()
  await bubble().locator('textarea:focus').waitFor()
  console.log('PASS selection to focused memo (ms)', Math.round(performance.now() - start))
  assert.equal(
    await page.locator('mark.highlight').evaluate((el) => el.style.getPropertyValue('--ink')),
    '#66cd9a',
  )
  await btn('记号笔', bubble()).click()
  await page.locator('mark.pen').waitFor()
  await bubble().locator('textarea').fill('   ')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('mark[data-note]').count(), 0)
  await choose(1)
  await btn('金黄').click()
  await btn('写心得').click()
  await page.locator('.paper h1').click()
  assert.equal(await page.locator('mark[data-note]').count(), 0)
  await page.locator('.paper').evaluate((el) => {
    const range = new Range()
    range.setStart(el.querySelectorAll('p')[1], 0)
    range.setEndAfter(el.querySelector('.photo'))
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await btn('写心得').click()
  const mixed = await page.locator('.photo').getAttribute('data-note')
  assert(mixed)
  assert.deepEqual(
    await page
      .locator('mark.highlight')
      .evaluateAll((nodes) => [...new Set(nodes.map((n) => n.dataset.note))]),
    [mixed],
  )
  await btn('完成', bubble()).click()
  assert.equal(await page.locator('.paper [data-note]').count(), 0)
  await choose(0, '荧光笔')
  assert.equal(await bubble().count(), 0)
  await page.locator('mark.highlight').first().click()
  assert.equal(await page.locator('p.noteFocus').count(), 1, '新建心得时也应显示所选段落')
  await bubble().locator('textarea').fill('需要复查的思路')
  const movePopup = async (dx, dy, cancel = false) => {
    const color = await btn('浅紫', bubble()).boundingBox()
    const done = await btn('完成', bubble()).boundingBox()
    const x = (color.x + color.width + done.x) / 2
    const y = done.y + done.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const originalBox = await bubble().boundingBox()
  const moveStart = performance.now()
  await movePopup(105, 48)
  const moved = await bubble().boundingBox()
  assert.equal(moved.x, originalBox.x + 105, '从顶部拖动应平移整个编辑框')
  assert.equal(moved.y, originalBox.y + 48)
  assert.equal(await bubble().locator('textarea:focus').count(), 1)
  console.log('PASS move memo editor (ms)', Math.round(performance.now() - moveStart))
  await page.mouse.move(8, 8)
  await app.shot('note-editor-moved')
  await movePopup(-60, 15, true)
  assert.deepEqual(await bubble().boundingBox(), moved)
  await btn('薄荷', bubble()).click()
  assert.deepEqual(await bubble().boundingBox(), moved)
  await btn('金黄', bubble()).click()
  await movePopup(-1600, -1200)
  const edge = await bubble().boundingBox()
  assert.equal(edge.x, 8)
  assert.equal(edge.y, 8)
  const handle = btn('移动心得编辑框', bubble())
  await handle.press('ArrowRight')
  await handle.press('ArrowDown')
  assert.deepEqual(await bubble().boundingBox(), { ...edge, x: 28, y: 28 })
  await handle.dblclick()
  assert.deepEqual(await bubble().boundingBox(), originalBox)
  await movePopup(110, 80)
  const beforeResize = await bubble().boundingBox()
  const grip = bubble().getByRole('separator', { name: '调整心得输入框高度' })
  const height = () =>
    bubble()
      .locator('textarea')
      .evaluate((el) => el.offsetHeight)
  const drag = async (distance, cancel = false) => {
    const b = await grip.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + distance, { steps: 6 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const initial = await height()
  await drag(90)
  assert.equal(await height(), initial + 90)
  await drag(40, true)
  assert.equal(await height(), initial + 90)
  await drag(850)
  const limit = Number(await grip.getAttribute('aria-valuemax'))
  assert(limit > initial && limit <= 360)
  assert.equal(await height(), limit)
  await drag(-600)
  assert.equal(await height(), 64)
  await grip.press('ArrowDown')
  assert.equal(await height(), 84)
  await grip.press('End')
  assert.equal(await height(), limit)
  await grip.dblclick()
  assert.equal(await height(), initial)
  assert.deepEqual(await bubble().boundingBox(), beforeResize)
  assert.equal(await bubble().locator('textarea').inputValue(), '需要复查的思路')
  console.log('PASS memo drag bounds, cancel, keyboard + reset', initial, limit)
  await btn('完成', bubble()).click()
  const mark = page.locator('mark[data-note]').first()
  const id = await mark.getAttribute('data-note')
  await choose(0, '写心得')
  assert.equal(await bubble().locator('textarea').inputValue(), '需要复查的思路')
  const before = performance.now()
  const states = async () =>
    bubble()
      .locator('button[aria-pressed]')
      .evaluateAll((nodes) =>
        nodes.filter((n) => n.getAttribute('aria-pressed') === 'true').map((n) => n.ariaLabel),
      )
  assert.equal(await btn('荧光笔', bubble()).count(), 1, '已有心得缺少荧光笔')
  assert.deepEqual(await states(), ['荧光笔', '金黄'])
  for (const [label, kind] of [
    ['荧光笔', 'highlight'],
    ['记号笔', 'pen'],
    ['记号笔', 'pen'],
  ]) {
    await btn(label, bubble()).click()
    assert.deepEqual(await states(), [label, '金黄'])
    assert.deepEqual(
      await page
        .locator('mark[data-note]')
        .evaluateAll((nodes) => [...new Set(nodes.map((n) => n.dataset.note + '/' + n.className))]),
      [id + '/' + kind],
    )
    assert.equal(await page.locator('p.noteFocus').count(), 1)
  }
  console.log(
    'PASS switch and reselect across inline runs (3 clicks + assertions, ms)',
    Math.round(performance.now() - before),
  )
  await btn('天蓝', bubble()).click()
  assert.equal(
    await bubble()
      .locator('textarea')
      .evaluate((el) => el === document.activeElement),
    true,
  )
  await tag().fill('复习')
  await tag().press('Enter')
  await btn('移除标签 复习', bubble()).waitFor()
  await tag().fill('Project A')
  await btn('添加标签', bubble()).click()
  await tag().fill('复习，重点, C#')
  await tag().press('Enter')
  assert.equal(await bubble().locator('.tagChip').count(), 4)
  await btn('移除标签 重点', bubble()).click()
  await page.mouse.move(0, 0)
  await app.shot('note-tags')
  await tag().press('Escape')
  await bubble().waitFor({ state: 'detached' })
  await mark.click()
  assert.deepEqual(await states(), ['记号笔', '天蓝'])
  assert.deepEqual(await bubble().locator('footer button').allTextContents(), ['删除心得'])
  await btn('删除心得', bubble()).click()
  await page.getByRole('dialog').getByText('取消').click()
  assert.equal(await bubble().locator('textarea').inputValue(), '需要复查的思路')
  await btn('荧光笔', bubble()).click()
  await btn('完成', bubble()).click()
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').waitFor()
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await page.setViewportSize({ width: 375, height: 490 })
  await choose(1)
  assert(await page.locator('.annotator').evaluate((el) => el.scrollWidth === el.clientWidth))
  await app.shot('note-entry-small')
  await btn('写心得').click()
  await bubble().locator('textarea:focus').waitFor()
  await btn('记号笔', bubble()).click()
  await btn('添加标签 复习', bubble()).click()
  await tag().fill('完成时保留')
  await btn('完成', bubble()).click()
  await page.keyboard.press('Control+e')
  await page.locator('.paper.read').waitFor()
  await page.setViewportSize(viewport)
  await page.locator('mark.pen').first().click()
  assert.equal(await btn('移除标签 完成时保留', bubble()).count(), 1, '完成时不能漏掉最后一个标签')
  await btn('移除标签 完成时保留', bubble()).click()
  await btn('完成', bubble()).click()
  const photo = page.locator('.photo')
  await photo.click()
  await btn('写心得').click()
  await bubble().locator('textarea:focus').waitFor()
  assert.equal(await photo.getAttribute('data-pen'), 'highlight')
  await page.keyboard.press('Escape')
  assert.equal(await photo.getAttribute('data-pen'), null)
  await photo.click()
  await btn('记号笔').click()
  const photoId = await photo.getAttribute('data-note')
  await choose(2, '写心得')
  assert.equal(await photo.getAttribute('data-note'), photoId, '框选相同图片应沿用单击时的标记')
  assert.equal(await photo.getAttribute('data-pen'), 'pen')
  await bubble().locator('textarea').fill('图片心得')
  await btn('完成', bubble()).click()
  await photo.click()
  assert.equal(await bubble().locator('textarea').inputValue(), '图片心得')
  await btn('荧光笔', bubble()).click()
  assert.equal(await photo.getAttribute('data-pen'), 'highlight')
  await btn('完成', bubble()).click()
  await page.keyboard.press('Control+e')
  const live = page.locator('.paper.live mark.highlight').first()
  await live.click()
  assert.equal(await bubble().count(), 0, '普通点击仍可放置光标')
  await live.click({ modifiers: ['Alt'] })
  assert.equal(await bubble().locator('textarea').inputValue(), '需要复查的思路')
  await btn('完成', bubble()).click()
  await page.keyboard.press('Control+e')
  await page.locator('.paper.read').waitFor()
  await app.delay(650)
  assert.deepEqual(app.errors, [])
  await app.quit()
  const records = JSON.parse(fs.readFileSync(path.join(root, profile, 'workspace.json'))).records
  const notes = Object.values(records).find((m) => m.path === file).notes
  assert.equal(notes.length, 3)
  assert.deepEqual(notes[0].tags, ['复习', 'Project A', 'C#'])
  assert.deepEqual(notes[1].tags, ['复习'])
  assert.equal(notes[2].memo, '图片心得')
  assert.equal(notes[0].id, id)
  assert.equal(notes[0].color, '#66b6ff')
  assert.equal(notes[0].kind, 'highlight')
  // Older versions could store an underline without a pen, even on images.
  notes[0].kind = notes[2].kind = 'memo'
  const state = path.join(root, profile, 'workspace.json')
  fs.writeFileSync(state, JSON.stringify({ ...JSON.parse(fs.readFileSync(state)), records }))
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  app = await launch([file], profile)
  page = app.page
  await page.locator('mark.pen').first().click()
  assert.equal(await page.locator('.photo').getAttribute('data-pen'), 'pen')
  assert.equal(await page.locator('mark.memo').count(), 0)
  assert.deepEqual(await states(), ['记号笔', '天蓝'])
  await btn('荧光笔', bubble()).click()
  assert.equal(await bubble().locator('textarea').inputValue(), '需要复查的思路')
  assert.deepEqual(await states(), ['荧光笔', '天蓝'])
  await bubble().locator('textarea').press('Control+Enter')
  await bubble().waitFor({ state: 'detached' })
  await page.locator('mark.highlight').first().click()
  await btn('检索标签 复习', bubble()).click()
  await page.locator('.global').waitFor()
  assert.equal(await page.locator('.filters [aria-label="标签"]').inputValue(), '复习')
  assert.equal(await page.locator('.results button').count(), 2)
  await page.keyboard.press('Escape')
  await page.locator('mark.highlight').first().click()
  assert.equal(await btn('移除标签 复习', bubble()).count(), 1, '点标签名称不会误删')
  await page.setViewportSize({ width: 375, height: 320 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  const long = '这是很长的标签'.repeat(14)
  await tag().fill(long)
  await tag().press('Enter')
  await app.shot('note-tags-small')
  assert(
    await bubble().evaluate((el) => {
      const r = el.getBoundingClientRect()
      return (
        r.x >= 0 &&
        r.right <= innerWidth &&
        r.top >= 0 &&
        r.bottom <= innerHeight &&
        el.scrollWidth === el.clientWidth
      )
    }),
  )
  await btn('移除标签 ' + long, bubble()).click()
  await btn('记号笔', bubble()).click()
  await btn('完成', bubble()).click()
  const memo = bubble().locator('textarea')
  await page.locator('mark.pen').first().click()
  await memo.press('Control+a')
  await memo.press('Delete')
  await memo.press('Control+Enter')
  await page.locator('mark.pen').first().click()
  assert.equal(await memo.inputValue(), '')
  assert.equal(await btn('移除标签 复习', bubble()).count(), 1)
  await memo.fill('连同标记一起删除')
  await btn('删除心得', bubble()).click()
  const question = page.getByRole('dialog')
  assert.match(await question.innerText(), /标记.*标签/)
  await btn('删除', question).click()
  await bubble().waitFor({ state: 'detached' })
  assert.equal(await page.locator('mark[data-note="' + id + '"]').count(), 0)
  assert.equal(await page.locator('mark.pen').count(), 1)
  await app.delay(650)
  const saved = JSON.parse(fs.readFileSync(path.join(root, profile, 'workspace.json'))).records
  assert.deepEqual(
    Object.values(saved)
      .find((m) => m.path === file)
      .notes.map((n) => n.kind),
    ['pen', 'pen'],
  )
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  console.log('PASS private memo, tag add/remove/reuse, photo, durable state, original BOM/CRLF')
  assert.deepEqual(app.errors, [])
} finally {
  await app.quit()
}
