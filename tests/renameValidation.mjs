import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'rename-validation-'))
const profile = path.join(dir, 'profile')
const state = path.join(profile, 'workspace.json')
const source = path.join(dir, '导入.md')
const body = '\ufeff原件\r\n'
fs.mkdirSync(profile)
fs.writeFileSync(source, body)
fs.writeFileSync(
  state,
  JSON.stringify({
    version: 1,
    started: true,
    records: { m: { id: 'm', path: source, name: '导入.md', assets: [], notes: [], tags: [] } },
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'empty', name: '空分类', children: [] },
          { id: 'other', name: '收件', children: [{ id: 'item', doc: 'm', name: '', children: [] }] },
        ],
      },
    ],
  }),
)
const { page, errors, quit, shot, delay, rpc } = await launch([source], path.relative(root, profile))
const input = page.locator('.treeRow input')
const row = (id) => page.locator('#' + id)
const failures = []
const check = (label, test) => {
  console.log(test ? 'PASS' : 'FAIL', label)
  if (!test) failures.push(label)
}
async function submit(id, name) {
  if (!(await input.isVisible())) await row(id).press('F2')
  await input.fill(name)
  await input.press('Enter')
  await delay(80)
}
async function selected() {
  if (!(await input.isVisible())) return
  return input.evaluate((el) =>
    el === document.activeElement ? el.value.slice(el.selectionStart, el.selectionEnd) : '',
  )
}
try {
  await page.waitForSelector('#empty')
  await assert.rejects(rpc('createDocument', { folders: ['Home', 'COM¹.txt'] }))
  await assert.rejects(rpc('rename', { path: source, name: 'LPT².草稿' }))
  assert.equal(fs.readFileSync(source, 'utf8'), body)
  await submit('empty', '资料/一月')
  check('empty category flags the offending character immediately', (await selected()) === '/')
  check(
    'message identifies the invalid character',
    await page.locator('.toast').filter({ hasText: '「/」' }).isVisible(),
  )
  if (process.argv.includes('--shots')) await shot('rename-invalid')
  if (await input.isVisible()) {
    await page.keyboard.insertText('·')
    await page.keyboard.press('Enter')
    await input.waitFor({ state: 'hidden' })
    check('one character corrects the name', (await row('empty').getAttribute('title')) === '资料·一月')
  }
  for (const [name, bad] of [
    ['COM¹.txt', 'COM¹'],
    ['Con.txt', 'Con'],
    ['NUL', 'NUL'],
    ['记录.', '.'],
    ['周记?', '?'],
  ]) {
    await submit('other', name)
    check('invalid category ' + name, (await selected()) === bad)
    await page.keyboard.press('Escape')
  }
  check('Escape leaves category unchanged', (await row('other').getAttribute('title')) === '收件')
  await submit('item', '来稿?终稿')
  check('file name can be corrected before leaving the field', (await selected()) === '?')
  if (await input.isVisible()) {
    await page.keyboard.insertText(' · ')
    await input.press('Enter')
    await page.waitForFunction(() => document.querySelector('#item').title.endsWith('来稿 · 终稿.md'))
  }
  await row('empty').press('F2')
  await input.fill('来稿:原文')
  await page.locator('.paper.read p').first().click()
  await input.waitFor({ state: 'hidden' })
  check(
    'invalid blur does not trap focus or keep invalid name',
    (await row('empty').getAttribute('title')) !== '来稿:原文',
  )
  await submit('other', '.归档（📚）')
  await input.waitFor({ state: 'hidden' })
  check('leading dot and emoji are valid', (await row('other').getAttribute('title')) === '.归档（📚）')
  assert.deepEqual(errors, [])
  await delay(600)
  const saved = JSON.parse(fs.readFileSync(state, 'utf8'))
  check(
    'corrected file name persisted with original extension and bytes',
    path.basename(saved.records.m.path) === '来稿 · 终稿.md' &&
      fs.readFileSync(saved.records.m.path, 'utf8') === body,
  )
} finally {
  await quit()
}
assert.deepEqual(failures, [])
