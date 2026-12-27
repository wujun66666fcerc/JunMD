import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'quick-return-'))
const file = path.join(dir, '行程.md')
fs.writeFileSync(file, '第一段\n\n这一行测试选区。')
const { page, delay, quit, errors } = await launch([file], path.basename(dir) + '/profile')
try {
  await page.waitForSelector('.paper.read')
  await page.keyboard.press('Control+e')
  const run = page.locator('.live :is(p[data-run], p [data-run])').last()
  await run.waitFor()
  const bad = []
  for (let i = 0; i < 20; i++) {
    const left = i % 6
    await run.evaluate((el, left) => {
      el.closest('.live').focus()
      const node = el.firstChild
      const sel = getSelection()
      sel.setBaseAndExtent(node, left + 2, node, left)
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'F',
          code: 'KeyF',
          shiftKey: true,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    }, left)
    const search = page.locator('.global header input')
    await search.waitFor()
    await search.fill('试着搜索' + i)
    await page.keyboard.press('Escape')
    await search.waitFor({ state: 'hidden' })
    const returned = await page.evaluate(() => [
      document.activeElement.matches('.live'),
      getSelection().anchorOffset,
      getSelection().focusOffset,
    ])
    if (!returned[0] || returned[1] !== left + 2 || returned[2] !== left) bad.push([i, returned])
  }
  console.log('wrong after immediate shortcut', bad.length, 'of 20', bad.slice(0, 4))
  assert.deepEqual(errors, [])
  assert.equal(bad.length, 0)
  const key = (k) => page.keyboard.press(k)
  await key('Control+Shift+f')
  const edit = page.locator('.global input')
  await edit.fill('行程')
  const tabs = []
  for (const keyName of ['Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
    await key(keyName)
    tabs.push(
      await page.evaluate(() =>
        document.activeElement.closest('.global')
          ? document.activeElement.getAttribute('aria-label') || document.activeElement.innerText
          : 'outside',
      ),
    )
  }
  console.log('focus order', tabs)
  await page.locator('.global select').first().focus()
  await key('Control+Shift+f')
  const again = await edit.evaluate(
    (el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length,
  )
  await edit.focus()
  await key('Control+f')
  await delay(100)
  const blocked = await edit.evaluate(
    (el) => document.activeElement === el && !document.querySelector('.find'),
  )
  console.log('repeat shortcut, no hidden find', again, blocked)
  assert(!tabs.includes('outside'))
  assert(again && blocked)
  await key('Escape')
  assert.equal(fs.readFileSync(file, 'utf8'), '第一段\n\n这一行测试选区。')
} finally {
  await quit()
}
