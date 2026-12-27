import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'source-note-'))
const file = path.join(dir, '两次.md'),
  profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const word = '坐地铁'
const link = '[推荐路线](https://example.org/出行计划/' + word + '/map-of-the-area)'
const prefix = '🌙 ' + link + '，甲'
const first = prefix + word + '，乙' + word + '。'
const second = '## 如何**上车**？'
const third = '在 \x60入口\x60 **上车**，去海边。'
const table = '| 类别 | 行程 |\n| --- | --- |\n| 西线 | **搭车** |\n| 东线 | 搭车 |'
const code = '~~~js\nconst next = "搭车"\n~~~'
const source = [first, second, third, table, code].join('\n\n')
const bytes = (t) => '\ufeff' + t.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(source))
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: true } }),
)
const { page, quit, errors, delay, shot } = await launch([file], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const btn = (name) => page.getByRole('button', { name, exact: true })
const writer = page.locator('.writer')
const select = async (from, to) => {
  await writer.evaluate(
    (el, [from, to]) => {
      el.focus()
      el.setSelectionRange(from, to)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    },
    [from, to],
  )
  await delay(95)
}
const fail = []
const check = (label, ok) => {
  console.log(ok ? 'PASS' : 'FAIL', label)
  if (!ok) fail.push(label)
}
try {
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  await writer.waitFor()
  await select(prefix.length, prefix.length + word.length)
  await btn('写心得').click()
  await page.locator('.bubble textarea').fill('只标甲的路线')
  await btn('完成').click()
  const firstAt = await page
    .locator('mark[data-note]')
    .first()
    .evaluate((el) => {
      const r = new Range()
      r.selectNodeContents(el.closest('p'))
      r.setEndBefore(el)
      return r.toString()
    })
  check('a long hidden destination never shifts a visible source selection', firstAt === '🌙 推荐路线，甲')
  console.log('before the mark', firstAt)
  if (process.argv.includes('--shots')) await shot('source-note')
  await select(source.indexOf(word), source.indexOf(word) + word.length)
  check(
    'the hidden link destination does not mark the visible word',
    !(await page.locator('.annotator').count()),
  )
  await key('Escape')
  const title = source.indexOf('如何')
  await select(title, title + '如何**上车**？'.length)
  const visible = await btn('写心得').count()
  check('can select across formatting with no syntax in the note', visible === 1)
  if (visible) {
    await btn('写心得').click()
    await page.locator('.bubble textarea').fill('标题的心得')
    await btn('完成').click()
    check(
      'title contains only the rendered text',
      (await page.locator('h2 mark').allTextContents()).join('') === '如何上车？',
    )
  }
  for (const [label, from, where] of [
    ['inline code', source.indexOf('入口'), 'p code mark'],
    ['table', source.indexOf('搭车'), 'tbody tr:first-child td strong mark'],
    ['fence', source.lastIndexOf('搭车'), 'pre mark'],
  ]) {
    await select(from, from + 2)
    const pen = btn('记号笔')
    if (await pen.count()) await pen.click()
    check(
      label + ' follows the same selection as the preview',
      (await page.locator(where).allTextContents()).join('') === source.slice(from, from + 2),
    )
    await key('Escape')
  }
  await btn('源码').click()
  await writer.waitFor()
  await writer.evaluate((el, end) => {
    el.focus()
    el.setSelectionRange(0, end)
  }, first.length + 2)
  await key('Delete')
  assert.equal(await writer.inputValue(), source.slice(first.length + 2))
  await btn('私人笔记').click()
  const row = page.locator('.notelist > button').filter({ hasText: '只标甲的路线' })
  await row.waitFor()
  check('raw source drawer reflects the deletion', (await row.innerText()).includes('需重新关联'))
  await row.click()
  await page.waitForSelector('.paper.read')
  await page
    .locator('.paper.read p')
    .first()
    .evaluate((el) => {
      const r = new Range()
      r.selectNodeContents(el)
      getSelection().removeAllRanges()
      getSelection().addRange(r)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await page.locator('.annotator').waitFor()
  check('one click starts reattachment', (await btn('关联到此处').count()) === 1)
  await key('Escape')
  await btn('源码').click()
  await writer.focus()
  await key('Control+z')
  assert.equal(await writer.inputValue(), source)
  await btn('私人笔记').click()
  check('raw drawer reflects undo', !(await row.innerText()).includes('需重新关联'))
  await row.click()
  await page.waitForSelector('.paper.read p mark')
  await delay(170)
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(source))
  assert.deepEqual(errors, [])
  assert.deepEqual(fail, [])
} finally {
  await quit()
}
