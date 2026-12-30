import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'note-search-'))
const file = path.join(dir, '车站.md'),
  other = path.join(dir, '空白.md')
const more = Number(process.argv.find((a) => /^\d+$/.test(a))) || 900
const count = process.argv.includes('--many') ? 600 : 42
const note = (i) => ({
  id: 'm' + i,
  at: 0,
  quote: '第' + i + '站进站',
  kind: 'highlight',
  color: '#ffcf46',
  before: '',
  after: '',
  memo:
    '起点🧑🏽‍🔧' +
    '前'.repeat(23) +
    '南风' +
    ('第' + i + '行 云A2').repeat(more) +
    '👨‍👨‍👧‍👦' +
    '行'.repeat(23) +
    '北麓' +
    i +
    '号。',
  tags: ['旅程'],
})
const notes = Array.from({ length: count }, (_, i) => note(i))
let source = ''
for (const n of notes) {
  n.at = source.length
  source += n.quote + '。\n\n'
}
fs.writeFileSync(file, source)
fs.writeFileSync(other, '星期四')
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const state = path.join(profile, 'workspace.json')
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records: { d: { id: 'd', name: path.basename(file), path: file, assets: [], notes, tags: [] } },
    tree: [{ id: 'junmd-home', name: 'Home', children: [{ id: 'row', doc: 'd', name: '', children: [] }] }],
  }),
)
const { page, errors, quit, shot } = await launch([other], path.relative(root, profile))
try {
  await page.locator('.paper p').first().waitFor()
  await page.setViewportSize({ width: 650, height: 510 })
  const key = (k) => page.keyboard.press(k)
  const started = Date.now()
  await key('Control+Shift+f')
  const input = page.locator('.global header input')
  await input.waitFor({ timeout: 15000 })
  const initial = Date.now() - started
  const lengths = await page
    .locator('.results button>span')
    .evaluateAll((els) => els.map((e) => e.textContent.length))
  const rows = await input.evaluate(async (el) => {
    const frame = () => new Promise(requestAnimationFrame)
    await Promise.all(
      el
        .closest('.global')
        .getAnimations()
        .map((a) => a.finished),
    )
    await frame()
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const result = []
    for (const word of ['南风', '北麓', '南风', '北麓', '北麓2号']) {
      const before = performance.now()
      set.call(el, word)
      el.dispatchEvent(new InputEvent('input', { bubbles: true }))
      await frame()
      await frame()
      const panel = document.querySelector('.results')
      const hit = panel.querySelector('.searchExcerpt')
      const mark = hit.querySelector('mark')
      const title = hit.closest('button').title
      const screen = panel.getBoundingClientRect()
      const box = mark.getBoundingClientRect()
      result.push({
        word,
        ms: Math.round(performance.now() - before),
        n: panel.children.length,
        length: hit.textContent.length,
        title: title.length,
        valid: hit.textContent.isWellFormed() && title.isWellFormed(),
        mark: mark.textContent,
        visible: box.x >= screen.left && box.right <= screen.right && box.width > 0,
      })
    }
    return result
  })
  console.log('notes', JSON.stringify({ initial, max: Math.max(...lengths), rows }))
  if (process.argv.includes('--shots')) await shot('global-memo')
  assert(Math.max(...lengths) < 240, 'opening should only lay out a preview of each note')
  for (const r of rows) {
    assert(r.mark === r.word && r.valid && r.visible)
    assert.equal(r.n, r.word === '北麓2号' ? 1 : Math.min(count, 60))
    assert(r.title < r.length + file.length + 40 && r.length < 200)
  }
  await key('Enter')
  await page.locator('.global').waitFor({ state: 'hidden' })
  await page.locator('.paper p').filter({ hasText: notes[2].quote }).waitFor()
  await page.locator('[data-note="m2"]').first().waitFor()
  assert.equal(await page.locator('.bubble,.noteFocus,.notelist').count(), 0)
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-note="m2"]')].some((el) =>
      el.getAnimations().some((a) => a.id === 'note-location'),
    ),
  )
  const drawer = page.locator('.notelist')
  const search = drawer.locator('input')
  const button = page.getByRole('button', { name: '私人笔记', exact: true })
  const entered = Date.now()
  await button.click()
  await search.waitFor()
  const list = drawer.locator(':scope > button')
  const first = await list.first().evaluate((el) => ({
    title: el.title.length,
    text: el.textContent.length,
    focused: document.activeElement === document.querySelector('.notelist input'),
  }))
  const drawerMs = Date.now() - entered
  await search.fill('北麓2号')
  assert.equal(await list.count(), 1)
  const match = await list.first().evaluate((el) => {
    const box = el.getBoundingClientRect()
    const mark = el.querySelector('mark')
    const rect = mark?.getBoundingClientRect()
    return {
      hit: mark?.textContent,
      length: el.textContent.length,
      visible:
        !!rect &&
        rect.width > 0 &&
        rect.left >= box.left &&
        rect.right <= box.right &&
        rect.top >= box.top &&
        rect.bottom <= box.bottom,
    }
  })
  console.log('private notes', JSON.stringify({ drawerMs, first, match }))
  if (process.argv.includes('--shots')) await shot('memo-result')
  assert.equal(match.hit, '北麓2号')
  assert(first.title < 230 && first.text < 250 && match.length < 250 && first.focused && match.visible)
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert(await drawer.isVisible())
  await search.fill('南风')
  await key('ArrowDown')
  assert(await list.first().evaluate((el) => document.activeElement === el))
  await key('ArrowDown')
  assert(await list.nth(1).evaluate((el) => document.activeElement === el))
  await key('ArrowUp')
  await key('ArrowUp')
  assert(await search.evaluate((el) => document.activeElement === el))
  await key('ArrowUp')
  assert(await list.last().evaluate((el) => document.activeElement === el))
  const end = await drawer.evaluate(async (panel) => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    const view = panel.getBoundingClientRect(),
      field = panel.querySelector('input').getBoundingClientRect()
    const hit = document.activeElement.getBoundingClientRect()
    return {
      scroll: panel.scrollTop,
      top: view.top,
      bottom: view.bottom,
      field: field.top,
      first: hit.top,
      last: hit.bottom,
    }
  })
  console.log('last note', end)
  if (process.argv.includes('--shots')) await shot('memo-last')
  assert(end.scroll > 0 && end.field >= end.top && end.first >= end.field && end.last <= end.bottom + 1)
  await key('ArrowDown')
  assert(await search.evaluate((el) => el === document.activeElement))
  await search.fill('北麓')
  assert.equal(await drawer.evaluate((el) => el.scrollTop), 0)
  await search.fill('第5站')
  assert.equal(await list.locator('b mark').textContent(), '第5站')
  await search.fill('北麓2号')
  await key('Enter')
  await drawer.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.bubble,.noteFocus').count(), 0)
  const opened = Date.now()
  await page.setViewportSize({ width: 1350, height: 840 })
  const margin = page.locator('[data-memo="m2"] button')
  const memo = margin.locator('bdi')
  await memo.waitFor({ timeout: 20000 })
  const wide = Date.now() - opened
  await margin.focus()
  await key('End')
  const point = await memo.evaluate((el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) {
      const node = w.currentNode
      const pos = node.data.indexOf('。')
      if (pos < 0) continue
      const range = document.createRange()
      range.setStart(node, pos)
      range.setEnd(node, pos + 1)
      const box = range.getBoundingClientRect()
      const scope = el.parentElement.getBoundingClientRect()
      if (box.top < scope.top - 1 || box.bottom > scope.bottom + 1 || !box.width) return
      return { x: box.left + 2, y: box.top + box.height / 2, scroll: el.parentElement.scrollTop }
    }
  })
  if (process.argv.includes('--shots')) await shot('long-memo-end')
  assert(point, 'End should reach the full note')
  const at = notes[2].memo.indexOf('。')
  console.log('wide margin', { wide, point, at })
  await page.mouse.dblclick(point.x, point.y)
  const edit = page.locator('.marginEdit textarea')
  await edit.waitFor()
  assert.equal(await edit.inputValue(), notes[2].memo)
  assert.equal(await edit.evaluate((el) => el.selectionStart), at)
  if (process.argv.includes('--shots')) await shot('long-memo-tail')
  await page.keyboard.insertText('返程')
  assert.equal(await edit.inputValue(), notes[2].memo.replace('。', '返程。'))
  await key('Control+z')
  assert.equal(await edit.inputValue(), notes[2].memo)
  await key('Escape')
  await edit.waitFor({ state: 'detached' })
  assert.equal(await memo.textContent(), notes[2].memo)
  await key('Home')
  const second = page.locator('[data-memo="m3"] button')
  await second.hover()
  await page.mouse.wheel(0, 900000)
  await page.waitForFunction((length) => {
    const el = document.querySelector('[data-memo="m3"] button>span')
    return (
      el?.textContent.length === length &&
      el.scrollTop > 0 &&
      Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 2 &&
      el.innerText.includes('北麓3号')
    )
  }, notes[3].memo.length)
  if (!process.argv.includes('--many')) {
    await page.setViewportSize({ width: 650, height: 510 })
    const focused = (el) => el.evaluate((node) => node === document.activeElement)
    const find = page.locator('.find input').first()
    for (const [name, keyName, selector] of [
      ['私人笔记', 'Control+f', '.notelist'],
      ['阅读偏好', 'Control+h', '.preferences'],
    ]) {
      const toggle = page.getByRole('button', { name, exact: true })
      await toggle.click()
      await key(keyName)
      await find.waitFor()
      assert.equal(await page.locator(selector).count(), 0, 'document search must be unobstructed')
      assert(await focused(find))
      await toggle.click()
      await page.locator(selector).waitFor()
      assert.equal(await find.count(), 0, 'only the requested panel should remain')
      await key('Escape')
      await page.locator(selector).waitFor({ state: 'detached' })
      if (name === '私人笔记') assert(await focused(toggle))
    }
    await key('Control+e')
    const live = page.locator('.live')
    await live
      .locator('p')
      .first()
      .evaluate((p) => {
        p.closest('.live').focus()
        const n = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
        getSelection().setBaseAndExtent(n, 2, n, 0)
      })
    await button.click()
    await search.fill('未命中')
    await key('Escape')
    assert(await focused(live))
    assert.deepEqual(
      await page.evaluate(() => [
        getSelection().toString(),
        getSelection().anchorOffset,
        getSelection().focusOffset,
      ]),
      ['第0', 2, 0],
    )
    await key('Control+/')
    const raw = page.locator('.writer')
    await raw.evaluate((el) => {
      el.focus()
      el.setSelectionRange(1, 3, 'backward')
    })
    await button.click()
    await search.fill('南风')
    await drawer.getByRole('button', { name: '关闭', exact: true }).click()
    assert(await focused(raw))
    assert.deepEqual(
      await raw.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [1, 3, 'backward'],
    )
  }
  assert.equal(JSON.parse(fs.readFileSync(state, 'utf8')).records.d.notes[2].memo, notes[2].memo)
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  assert.deepEqual(errors, [])
  console.log('PASS bounded note excerpts, match, keyboard and full memo', count, more)
} finally {
  await quit()
}
