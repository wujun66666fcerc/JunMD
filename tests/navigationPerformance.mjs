import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

// Run separately so other UI tests cannot interfere with frame timing.
// No machine-dependent timing thresholds. Compare the same test across builds.
async function measure(count, repeats) {
  const dir = fs.mkdtempSync(path.join(root, 'switch-'))
  const profile = path.join(dir, 'data')
  fs.mkdirSync(profile)
  const text =
    '## 文章章节\n\n学习**方法**以及文本内容测试的第一部分。\n\n继续阅读，查看下一段文字。\n\n'.repeat(
      repeats,
    )
  const files = ['甲', '乙'].map((name) => {
    const file = path.join(dir, name + '.md')
    fs.writeFileSync(file, '# ' + name + '\n\n' + text)
    return file
  })
  if (count > 2) {
    // Only the two documents that will actually be opened need disk contents.
    const records = {}
    const children = Array.from({ length: count - 2 }, (_, i) => {
      const name = '旅行' + i + '.md',
        doc = 'doc' + i
      records[doc] = { id: doc, name, path: path.join(dir, name), notes: [], assets: [], tags: [] }
      return { id: 'item' + i, name: '', doc, children: [] }
    })
    fs.writeFileSync(
      path.join(profile, 'workspace.json'),
      JSON.stringify({ version: 1, records, tree: [{ id: 'junmd-home', name: 'Home', children }] }),
    )
  }
  const { page, quit, delay, errors } = await launch(files, path.relative(root, profile))
  try {
    await page.waitForFunction(() => document.querySelector('.paper h1')?.textContent === '乙')
    await delay(450)
    const docs = page.locator('.treeRow.leaf')
    assert.equal(await docs.first().getAttribute('aria-setsize'), String(count))
    assert.equal(await docs.first().getAttribute('aria-posinset'), '1')
    const results = await page.evaluate(async () => {
      const targets = ['甲', '乙'].map((name) =>
        [...document.querySelectorAll('.treeRow')].find((row) => row.textContent === name + '.md'),
      )
      const times = []
      let double = 0
      for (let i = 0; i < 8; i++) {
        const row = targets[i % 2]
        const start = performance.now()
        row.click()
        while (document.querySelector('.paper h1').textContent + '.md' !== row.textContent) {
          if (performance.now() - start > 4000) throw Error('Document did not open')
          await new Promise(requestAnimationFrame)
          if (document.querySelectorAll('.treeRow.chosen,.treeRow.current').length > 1) double++
        }
        document.querySelector('.paper').getBoundingClientRect()
        times.push(Math.round(performance.now() - start))
        await new Promise((ok) => setTimeout(ok, 180))
      }
      return { times, double, blocks: document.querySelectorAll('.paper section[data-block]').length }
    })
    console.log(
      count + ' files. Click to layout (ms), samples with two highlights, blocks',
      JSON.stringify(results),
    )
    assert.deepEqual(errors, [])
    assert.equal(results.blocks, 1 + 3 * repeats)
    await docs.first().focus()
    await page.keyboard.press('End')
    await page.locator('.treeRow.leaf[aria-posinset="' + count + '"]:focus').waitFor()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.locator('.treeRow.leaf[aria-posinset="1"]:focus').waitFor()
  } finally {
    await quit()
  }
}
await measure(2, 500)
await measure(1000, 72)
