import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'outline-jump-'))
const files = ['城南', '城北'].map((name) => {
  const file = path.join(dir, name + '.md')
  fs.writeFileSync(
    file,
    '# ' +
      name +
      '\n\n' +
      Array.from({ length: 1200 }, (_, i) => '## 记录' + i + '\n\n沿路笔记。').join('\n\n'),
  )
  return file
})
const { page, errors, quit, shot } = await launch([files[0]], path.basename(dir) + '/profile')
const bar = page.locator('.active .headings')
const frame = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
try {
  page.setDefaultTimeout(5200)
  await page.setViewportSize({ width: 1320, height: 729 })
  await page.waitForSelector('.paper.read')
  await frame()
  const fast = await bar.evaluate(async (list) => {
    const next = () => new Promise(requestAnimationFrame)
    const misses = []
    const times = []
    const r = list.getBoundingClientRect()
    const rows = list.querySelectorAll('.heading')
    const stride =
      (rows[rows.length - 1].getBoundingClientRect().top - rows[1].getBoundingClientRect().top) /
      (rows.length - 2)
    let start = await next()
    for (let i = 0; i < 48; i++) {
      list.scrollTop = ((list.scrollHeight - list.clientHeight) * ((i * 11) % 48)) / 47
      const time = await next()
      const expected = Math.floor(list.scrollTop / stride) + 4
      const row = document
        .elementFromPoint(r.x + 92, r.y + (expected + 0.5) * stride - list.scrollTop)
        ?.closest('.heading')
      if (!row || Number(row.dataset.heading) !== expected) misses.push([i, row?.dataset.heading, expected])
      times.push(Math.round(time - start))
      start = time
    }
    return { misses, times }
  })
  console.log(
    'outline scrollbar',
    fast.misses.length,
    JSON.stringify(fast.misses.slice(0, 4)),
    fast.times.join(','),
  )
  await bar.evaluate((list) => {
    list.scrollTop = list.scrollHeight
  })
  await frame()
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    files[1],
  )
  await page.locator('.paper h1').filter({ hasText: '城北' }).waitFor()
  await frame()
  const y = await bar.evaluate((el) => el.scrollTop)
  console.log('new outline scroll', y)
  if (process.argv.includes('--shots')) await shot('outline-switch')
  assert(y < 1, 'another document opens at its own heading')
  assert.equal(await bar.locator('[aria-current="location"]').innerText(), '城北')
  assert.equal(fast.misses.length, 0, 'fast scrollbar drag should not show blank sections')
  assert.deepEqual(errors, [])
  console.log('PASS jumping by scrollbar and independent outline on switching documents')
} finally {
  await quit()
}
