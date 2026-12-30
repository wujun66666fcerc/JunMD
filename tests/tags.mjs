import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'tags-'))
const profile = path.basename(dir) + '/data'
fs.mkdirSync(path.join(dir, 'data'))
const settings = path.join(dir, 'data', 'workspace.json')
const records = {}
const tree = [{ id: 'junmd-home', name: 'Home', children: [] }]
const text = '春雨润物。\n\n冬雪无声。'
for (const [i, id] of ['a', 'b', 'removed'].entries()) {
  const name = id + '.md',
    file = path.join(dir, name)
  fs.writeFileSync(file, text)
  const notes = ['春雨润物。', '冬雪无声。'].map((quote, j) => ({
    quote,
    id: id + j,
    at: j * 5,
    before: '',
    after: '',
    color: '#ffcf46',
    memo: j ? '另一个心得' : '春日',
    tags: j ? [] : ['整理'],
    kind: 'pen',
  }))
  records[id] = { id, name, path: file, tags: i ? ['整理'] : ['专属主题'], notes, assets: [] }
  if (i < 2) tree[0].children.push({ id: 'node' + i, name: '', doc: id, children: [] })
}
fs.writeFileSync(settings, JSON.stringify({ version: 1, tree, records }))
const app = await launch([records.a.path], profile)
const { page, delay, errors } = app
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const results = page.locator('.results button')
const query = page.locator('.global input')
const filter = page.locator('.filters [aria-label="标签"]')
const dialog = (name) => page.getByRole('dialog', { name, exact: true })
const manager = dialog('管理标签')
const ready = async () => page.locator('.results[aria-busy=false]').waitFor({ state: 'attached' })
try {
  await page.locator('mark.pen').first().waitFor()
  await page.keyboard.press('Control+Shift+f')
  await query.fill('专属主题')
  await ready()
  assert.equal(await results.count(), 1, '全库搜索应当命中文档标签')
  assert.equal(await results.locator('.tagChip').count(), 1)
  await query.fill('')
  await filter.selectOption('整理')
  await ready()
  assert.equal(await results.count(), 3, '只列出实际使用标签的文档和笔记')
  await btn('管理标签').click()
  await manager.getByLabel('查找标签').fill('整理')
  assert.match(await manager.innerText(), /1 篇文档.+2 条笔记/)
  await btn('重命名 整理', manager).click()
  await dialog('重命名标签').locator('input').fill('专属主题')
  await btn('确定', dialog('重命名标签')).click()
  await btn('取消', dialog('合并标签？')).click()
  await btn('重命名 整理', manager).click()
  await dialog('重命名标签').locator('input').fill('专属主题')
  await btn('确定', dialog('重命名标签')).click()
  await btn('合并', dialog('合并标签？')).click()
  await manager.getByLabel('查找标签').fill('')
  await btn('筛选 专属主题', manager).click()
  await ready()
  assert.equal(await filter.inputValue(), '专属主题')
  assert.equal(await results.count(), 4)
  const entry = results.filter({ hasText: '春日' }).first()
  await entry.click({ button: 'right' })
  await btn('编辑笔记标签').click()
  const input = dialog('笔记标签').locator('input')
  await input.fill('输入法')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await input.inputValue(), '输入法')
  await input.press('Escape')
  await input.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', '设置提醒\n设置提醒，读书 2026')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  assert.equal(await dialog('笔记标签').locator('.tagChip').count(), 3)
  await btn('完成', dialog('笔记标签')).click()
  await ready()
  assert.equal(await entry.locator('.tagChip').count(), 3)
  await page.setViewportSize({ width: 720, height: 420 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await app.shot('tags-search-dark')
  for (const id of ['b', 'a']) {
    if (id === 'a') await page.keyboard.press('Control+Shift+f')
    await results
      .filter({ hasText: id + '.md' })
      .filter({ hasText: '春日' })
      .click()
    const mark = page.locator('[data-note=' + id + '0]')
    await mark.waitFor()
    await delay(150)
    assert.equal(await page.locator('.bubble').count(), 0, '全库搜索定位不应打开编辑框')
    const hint = await mark.evaluate((el) => ({
      marked: getComputedStyle(el).boxShadow !== 'none',
      repeats: el.getAnimations().some((a) => a.effect.getTiming().iterations > 1),
    }))
    assert.deepEqual(hint, { marked: true, repeats: false }, '减少动态效果时只作静态提示')
    const card = page.locator('[data-memo=' + id + '0] button')
    assert.equal(await card.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid')
  }
  await btn('私人笔记').click()
  const drawer = page.locator('.notelist')
  await app.shot('tags-drawer-dark')
  await btn('专属主题', drawer).click()
  assert.equal(await drawer.locator(':scope > button').count(), 1)
  await drawer.getByLabel('搜索本篇笔记').fill('冬雪')
  assert.equal(await drawer.locator(':scope > button').count(), 0)
  await btn('全部标签', drawer).click()
  assert.equal(await drawer.locator(':scope > button').count(), 1)
  await drawer.locator(':scope > button').click()
  await delay(150)
  assert.equal(await page.locator('.bubble').count(), 0)
  const located = page.locator('[data-note=a1]')
  assert.notEqual(await located.evaluate((el) => getComputedStyle(el).boxShadow), 'none')
  await located.click()
  await btn('完成', page.locator('.bubble')).click()
  await page.locator('button.filename').click()
  await btn('编辑文档标签').click()
  const doc = dialog('文档标签')
  await doc.locator('input').fill('不要保存')
  await doc.locator('input').press('Enter')
  await btn('取消', doc).click()
  await page.locator('button.filename').click()
  await btn('编辑文档标签').click()
  assert.equal(await doc.locator('.tagChip').count(), 1)
  await doc.locator('input').fill('新建专题')
  await btn('完成', doc).click()
  await page.keyboard.press('Control+Shift+f')
  await btn('管理标签').click()
  await app.shot('tag-manager')
  await btn('重命名 设置提醒', manager).click()
  await dialog('重命名标签').locator('input').fill('提醒')
  await btn('确定', dialog('重命名标签')).click()
  await btn('筛选 提醒', manager).waitFor()
  await btn('移除 专属主题', manager).click()
  await btn('移除', dialog('移除标签？')).click()
  await btn('关闭', manager).click()
  await ready()
  assert.equal(await filter.inputValue(), '')
  await delay(620)
  const saved = JSON.parse(fs.readFileSync(settings)).records
  assert.deepEqual(saved.a.tags, ['新建专题'])
  assert.deepEqual(saved.b.tags, [])
  assert.deepEqual(saved.removed, records.removed)
  for (const id of ['a', 'b']) {
    assert.deepEqual(
      saved[id].notes.map((n) => n.tags),
      [id === 'a' ? ['提醒', '读书 2026'] : [], []],
    )
    assert.deepEqual(
      saved[id].notes.map((n) => n.memo),
      ['春日', '另一个心得'],
    )
    assert.equal(fs.readFileSync(saved[id].path, 'utf8'), text)
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS document tag search, exact filters, note drawer, management scope, cancellation and persistence',
  )
} finally {
  await app.quit()
}
