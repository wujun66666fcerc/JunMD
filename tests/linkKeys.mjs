import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-keys-'))
const file = path.join(dir, '分组目录.md')
const count = 2400
const headings = Array.from({ length: count }, (_, i) => '### 项目 ' + (i + 1))
const original = ['先写一段文字。', '## 参考资料页', '## 参考资料', '## 更多参考资料', ...headings].join(
  '\n\n',
)
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(original))
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/profile')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frame()
}
const rows = page.locator('.linkResults')
const input = page.locator('dialog [aria-label="搜索章节或文档"]')
const live = page.locator('.paper.live')
const select = async () => {
  await live
    .locator('p')
    .first()
    .evaluate((p) => {
      const n = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()
      getSelection().setBaseAndExtent(n, 6, n, 2)
    })
  await frame()
}
const inspect = () =>
  rows.evaluate((el) => {
    const opts = [...el.querySelectorAll('[role=option]')]
    const title = (n) => n?.querySelector('span')?.firstChild?.textContent
    const sel = el.querySelector('[aria-selected=true]')
    const input = el.closest('dialog').querySelector('input')
    const box = el.getBoundingClientRect()
    const b = sel?.getBoundingClientRect()
    return {
      active: document.activeElement === input,
      role: input.getAttribute('role'),
      sel: title(sel),
      last: title(opts.at(-1)),
      name: document.activeElement.getAttribute('aria-label'),
      tab: opts.filter((x) => x.tabIndex >= 0).length,
      rows: opts.length,
      linked:
        !!sel?.id &&
        input.getAttribute('aria-activedescendant') === sel.id &&
        input.getAttribute('aria-controls') === el.id,
      visible: !!b && b.top >= box.top - 1 && b.bottom <= box.bottom + 1,
    }
  })
const selection = () =>
  live.evaluate((el) => {
    const s = getSelection()
    return [el === document.activeElement, s.toString(), s.anchorOffset > s.focusOffset]
  })
const save = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
}
const check = assert.ok

try {
  page.setDefaultTimeout(5500)
  await page.setViewportSize({ width: 980, height: 650 })
  await page.waitForSelector('.paper.read h3')
  await key('Control+e')
  await live.waitFor()
  await select()
  const old = await selection()
  assert.deepEqual(old, [true, '一段文字', true])
  await key('Control+k')
  const init = await inspect()

  check(
    init.role === 'combobox' && init.active && init.linked && init.tab === 0,
    'announce active option and keep single tab stop',
  )
  await key('Tab')
  const tab = await inspect()
  check(tab.name === '关闭', 'Tab reaches close')
  await input.focus()
  await key('PageDown')
  const pg = await inspect()
  check(pg.sel !== init.sel && pg.visible && pg.active, 'page down')
  await key('PageUp')
  check((await inspect()).sel === init.sel, 'page up')
  await key('End')
  const end = await inspect()

  check(end.sel === '项目 ' + count && end.visible && end.linked, 'last choice in one key')
  await key('Home')
  check((await inspect()).sel === init.sel, 'first choice')
  await rows.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await frame()
  const drag = await inspect()
  console.log('PASS last item and visible target', end.sel, drag.sel, drag.rows)
  check(drag.last === '项目 ' + count && drag.rows < 80 && drag.visible, 'full scrollbar and visible target')
  await input.fill('参考资料')
  await frame()
  const exact = await inspect()

  check(exact.sel === '参考资料' && exact.visible, 'exact match before substrings')
  if (process.argv.includes('--shots')) await shot('link-exact')
  await key('Home')
  check(await input.evaluate((el) => el.selectionStart === 0), 'Home edits a query')
  await key('Escape')
  const after = await selection()

  assert.deepEqual(after, old, 'restore backward selection on cancel')
  await select()
  await key('Control+k')
  await input.fill('参考资料')
  await key('Enter')
  await save()
  check(
    fs
      .readFileSync(file)
      .equals(bytes(original.replace('一段文字', '[一段文字](#' + encodeURIComponent('参考资料') + ')'))),
    'save selected target',
  )
  await key('Control+z')
  const undone = await selection()

  assert.deepEqual(undone, old, 'undo selection direction')
  await save()
  assert(fs.readFileSync(file).equals(bytes(original)))
  assert.deepEqual(errors, [])
  console.log('PASS exact match, query caret, keyboard, saved Markdown and backward selection')
} finally {
  await quit()
}
