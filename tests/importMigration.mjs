import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'migration-'))
const profile = path.join(path.basename(dir), 'data')
const home = path.join(root, profile)
const old = path.join(home, 'Legacy', 'UserData', 'Home')
const folder = path.join(home, 'UserData', 'Home', '工作')
const original = path.join(old, '笔记.md')
const image = path.join(old, '插图.png')
const external = path.join(old, '临时.md')
const pending = path.join(old, '稍后迁移.md')
fs.mkdirSync(old, { recursive: true })
fs.copyFileSync('.build/app/ui/mark.png', image)
fs.writeFileSync(original, '# 笔记\r\n\n![](插图.png)\r\n')
fs.writeFileSync(external, '临时')
const records = {}
const children = [original, external, pending].map((file, i) => {
  const id = 'd' + i
  records[id] = {
    id,
    path: file,
    name: path.basename(file),
    userFile: i !== 1 || undefined,
    tags: ['旧标签'],
    notes: [],
    assets: [],
  }
  return { id: 'entry' + i, name: '', doc: id, children: [] }
})
const state = path.join(home, 'workspace.json')
const seed = JSON.stringify({
  version: 1,
  records,
  tree: [{ id: 'junmd-home', name: 'Home', children: [{ name: '工作', id: 'folder', children }] }],
})
fs.writeFileSync(state, seed)
const read = () => JSON.parse(fs.readFileSync(state, 'utf8'))
let app = await launch([original], profile)
try {
  await app.page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  const copy = await app.page.locator('#entry0').getAttribute('title')
  assert.match(path.relative(folder, copy), /^doc-[a-f0-9]{32}\\笔记\.md$/)
  assert.deepEqual(fs.readFileSync(copy), fs.readFileSync(original))
  assert.equal(read().records.d1.path, external)
  assert.equal(read().records.d2.path, pending)
  assert.deepEqual(read().records.d0.tags, ['旧标签'])
  assert.equal(fs.readdirSync(folder).length, 1)
  await app.quit()
  // Reproduce interruption after copying but before the first successful workspace write.
  fs.writeFileSync(state, seed)
  fs.writeFileSync(pending, '下一次')
  app = await launch([original], profile)
  const { page } = app
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  assert.equal(read().records.d0.path, copy)
  assert.notEqual(read().records.d2.path, pending)
  assert.equal(fs.readdirSync(folder).length, 2)
  await page.locator('#entry1').click()
  await page.locator('.read').getByText('临时').waitFor()
  await page.keyboard.press('Control+/')
  await page.waitForSelector('.writer:focus')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('修改')
  await page.locator('#entry1').click({ button: 'right' })
  await page.locator('.menu').getByText('变更来源为应用内副本').click()
  await page.waitForFunction((p) => document.querySelector('#entry1').title !== p, external)
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  const switched = await page.locator('#entry1').getAttribute('title')
  assert.equal(fs.readFileSync(external, 'utf8'), '临时')
  assert.equal(fs.readFileSync(switched, 'utf8'), '临时修改')
  await page.locator('.writer').focus()
  await page.keyboard.press('Control+z')
  assert.equal(await page.locator('.writer').inputValue(), '临时')
  assert.deepEqual(app.errors, [])
  console.log('PASS managed-only migration, missing source retry, crash replay, pending edits and undo')
} finally {
  await app.quit()
}
