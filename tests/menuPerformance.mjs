import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

// Measure UI work, without reading fictitious documents or timing disk I/O.
const dir = fs.mkdtempSync(path.join(root, 'menuPerformance-'))
const file = path.join(dir, '工作进度.md')
fs.writeFileSync(file, '# 工作进度\n\n上周回顾')
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const records = {}
const items = Array.from({ length: 999 }, (_, i) => {
  const doc = 'doc' + i,
    name = '归档资料' + i + '.md'
  records[doc] = { id: doc, name, path: path.join(dir, name), notes: [], tags: [], assets: [] }
  return { id: 'item' + i, doc, name: '', children: [] }
})
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    records,
    tree: [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [{ id: 'group', name: '资料', children: items, fold: true }],
      },
    ],
  }),
)
fs.writeFileSync(records.doc998.path, '# 最后一篇\n\n目录跟随测试')
const { page, quit, errors, delay } = await launch([file], path.relative(root, profile))
try {
  await page.waitForSelector('.paper h1')
  await delay(400)
  const sample = await page.evaluate(async () => {
    const start = performance.now()
    document.querySelector('.top [aria-label="搜索"]').click()
    await new Promise(requestAnimationFrame)
    Array.from(document.querySelectorAll('.menu button')).at(-1).click()
    while (!document.querySelector('.global small')?.textContent.includes('1000')) {
      if (performance.now() - start > 10000) throw Error('Search failed')
      await new Promise(requestAnimationFrame)
    }
    document.querySelector('.results button').getBoundingClientRect()
    const search = Math.round(performance.now() - start)
    document.querySelector('.global [aria-label="关闭"]').click()
    await new Promise(requestAnimationFrame)
    const hidden = document.querySelectorAll('.results button').length
    const times = []
    for (let i = 0; i < 8; i++) {
      const time = performance.now()
      document.querySelector('.filename').click()
      await new Promise(requestAnimationFrame)
      document.querySelector('.menu').getBoundingClientRect()
      times.push(Math.round(performance.now() - time))
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(requestAnimationFrame)
    }
    return { search, hidden, times }
  })
  console.log(
    '1000 documents, blank search to first results (ms), hidden rows, file menu to layout (ms)',
    sample,
  )
  if (!process.argv.includes('--sample-only')) {
    await page.keyboard.press('Control+Shift+f')
    await page.waitForSelector('.results button')
    const count = await page.locator('.results button').count()
    assert.equal(sample.hidden, 0)
    assert.equal(count, 60)
    for (let cursor = count; cursor < 1000;) {
      await page.locator('.results').evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.waitForFunction((n) => document.querySelectorAll('.results button').length > n, cursor)
      cursor = await page.locator('.results button').count()
    }
    assert.equal(await page.locator('.results button').count(), 1000)
    assert.equal(await page.locator('.results button b').last().textContent(), '归档资料998.md')
    console.log('PASS first rendered group', count, 'and all 1000 reachable on scroll')
    await page.locator('.results button').last().click()
    await page.waitForFunction(() => document.querySelector('.paper h1')?.textContent === '最后一篇')
    const visible = () =>
      page.waitForFunction(() => {
        const tree = document.querySelector('.tree')
        const row = document.querySelector('#item998[aria-selected=true]')
        if (!tree || !row) return false
        const rect = row.getBoundingClientRect(),
          area = tree.getBoundingClientRect()
        return rect.top >= area.top - 1 && rect.bottom <= area.bottom + 1
      })
    await visible()
    await page.locator('.tree').evaluate((el) => (el.scrollTop = 0))
    await delay(120)
    assert.equal(await page.locator('.tree').evaluate((el) => el.scrollTop), 0)
    await page.keyboard.press('Control+b')
    await page.waitForSelector('.tree', { state: 'detached' })
    await page.keyboard.press('Control+b')
    await visible()
    console.log(
      'PASS search opens last item of collapsed folder, manual scroll stays independent, reopening library reveals active row',
    )
    assert.deepEqual(errors, [])
  }
} finally {
  await quit()
}
