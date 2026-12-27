import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root, rewriteSample } from './driver.mjs'

const errors = []
const quote = '记得带伞'
const check = (what, ok) => {
  console.log(ok ? 'PASS' : 'FAIL', what)
  if (!ok) errors.push(what)
}
for (const mode of process.argv.includes('--edge')
  ? ['sameEnd', 'keptEnd', 'sameStart']
  : ['selected', 'other', 'word', 'external', 'same', 'identical', 'sameEnd', 'keptEnd', 'sameStart']) {
  const dir = fs.mkdtempSync(path.join(root, 'repeat-note-'))
  const profile = path.join(dir, 'profile')
  const file = path.join(dir, '出行.md')
  const similar = mode === 'same' || mode === 'identical'
  const repeated = '明日行程'.repeat(14) + quote + '，下车后取票。'.repeat(10)
  const endOnly = mode === 'sameEnd' || mode === 'keptEnd'
  const a = similar
    ? repeated
    : mode === 'sameStart'
      ? quote + '去杭州'
      : endOnly
        ? '第一天，' + quote + '。'
        : '出差去北京，' + quote + '，到站后打车。'
  const b = similar
    ? repeated
    : mode === 'sameStart'
      ? quote + '去北京'
      : endOnly
        ? '第二天，' + quote + '。'
        : '明早去杭州，' + quote + '，坐地铁回家。'
  const other = mode === 'other' || mode === 'keptEnd'
  const which = mode === 'sameStart' ? 0 : 1
  const end = '行李放在前台。'
  const pre = mode === 'sameStart' ? '出行。\n\n' : ''
  const source = pre + [a, b, end].join('\n\n')
  const row = which + Number(!!pre)
  const encode = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
  fs.writeFileSync(file, encode(source))
  const { page, errors: pageErrors, delay, quit, shot } = await launch([file], path.relative(root, profile))
  const key = (k) => page.keyboard.press(k)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const writer = page.locator('.writer')
  const rows = page.locator('.paper.read p')
  const marked = () =>
    rows.evaluateAll((ps) => ps.flatMap((p, i) => (p.querySelector('mark[data-note]') ? [i] : [])))
  const status = async () => {
    await btn('私人笔记').click()
    const item = page.locator('.notelist > button').filter({ hasText: '这次出行的心得' })
    await item.waitFor()
    const missing = (await item.innerText()).includes('需重新关联')
    await key('Escape')
    return missing
  }
  const read = async () => {
    await btn('源码').click()
    await rows.first().waitFor()
    await delay(200)
  }
  try {
    await rows.nth(row).evaluate((el, q) => {
      const n = el.firstChild,
        pos = n.data.indexOf(q)
      getSelection().setBaseAndExtent(n, pos, n, pos + q.length)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    }, quote)
    await btn('写心得').click()
    await page.locator('.bubble textarea').fill('这次出行的心得')
    await btn('完成').click()
    assert.deepEqual(await marked(), [row])
    const start =
      other || which === 0
        ? pre.length
        : mode === 'word'
          ? source.lastIndexOf(quote)
          : mode === 'same'
            ? 0
            : a.length + 2
    const length =
      other || which === 0
        ? a.length + 2
        : mode === 'word'
          ? quote.length
          : mode === 'same'
            ? 0
            : b.length + 2
    const inserted = mode === 'same' ? '先看提示。\n\n' : ''
    const edited = source.slice(0, start) + inserted + source.slice(start + length)
    if (mode === 'external') {
      await rewriteSample(file, encode(edited))
      await page.waitForFunction(() => document.querySelectorAll('.paper.read p').length === 2)
      await delay(190)
    } else {
      await btn('源码').click()
      await writer.evaluate(
        (el, [a, b]) => {
          el.focus()
          el.setSelectionRange(a, b)
        },
        [start, start + length],
      )
      if (inserted) await page.keyboard.insertText(inserted)
      else await key('Delete')
      assert.equal(await writer.inputValue(), edited)
      await read()
    }
    const expected = other ? 0 : mode === 'same' ? 2 : -1
    const actual = await marked(),
      missing = await status()
    console.log(mode, { actual, missing })
    check(
      mode + ' mark follows exact passage or asks to reconnect',
      actual.join() === (expected < 0 ? '' : String(expected)) && missing === expected < 0,
    )
    if (process.argv.includes('--shots')) await shot('note-' + mode)
    await btn('源码').click()
    await writer.focus()
    await key('Control+z')
    assert.equal(await writer.inputValue(), source)
    await read()
    check(
      mode + ' undo restores the intended occurrence',
      (await marked()).join() === String(row) && !(await status()),
    )
    await page.waitForSelector('.filename[data-save-state=saved]')
    assert.equal(fs.readFileSync(file, 'utf8'), encode(source))
    assert.deepEqual(pageErrors, [])
  } finally {
    await quit()
  }
}
assert.deepEqual(errors, [])
