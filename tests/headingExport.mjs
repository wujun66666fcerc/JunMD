import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'heading-export-'))
const file = path.join(dir, '章节导航.md')
const output = path.join(dir, '阅读.html')
const total = 1800
const expected = Array.from({ length: total }, (_, i) => '章节-' + (total - i))
const links = expected.map((id, i) => '[入口' + i + '](#' + id + ')')
const titles = Array.from({ length: total }, (_, i) => '## 章节 ' + (i + 1))
const extra = [
  ['#API_v2', 'API_v2', 'api_v2'],
  ['#apiv2-1', 'APIv2', 'apiv2'],
  ['#readfile', '`read_file`', 'read_file'],
  ['#指南保密路径md', '[指南](<保密路径.md>)', '指南'],
  ['#指南-1', '**指南**', '指南-1'],
  ['#表-1', '表-1', '表-1'],
  ['#表', '表', '表'],
  ['#表-2', '表', '表-2'],
  ['#%E9%9B%A8%E5%A4%A9', '雨天', '雨天'],
]
const src = [
  '# 行程',
  ...links,
  ...extra.map(([target], i) => '[另' + i + '](' + target + ')'),
  ...titles,
  ...extra.map(([, title]) => '## ' + title),
].join('\n\n')
fs.writeFileSync(file, src)
const { page, errors, quit } = await launch([file], path.basename(dir) + '/profile')
try {
  await page.waitForSelector('.paper.read h2', { timeout: 12000 })
  await page.evaluate((output) => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'exportDestination') return send(m)
      chrome.webview.dispatchEvent(
        new MessageEvent('message', { data: { id: m.id, result: { path: output, hash: '' } } }),
      )
    }
    const gaps = []
    let last = performance.now()
    function tick(now) {
      gaps.push(Math.round(now - last))
      last = now
      requestAnimationFrame(tick)
    }
    window.gaps = gaps
    requestAnimationFrame(tick)
  }, output)
  await page.keyboard.press('Control+p')
  const format = page.locator('.exportChoices [data-format="html"]')
  await format.waitFor()
  await page.evaluate(() => (window.gaps.length = 0))
  const start = performance.now()
  await format.click()
  await page.waitForSelector('.exportChoices', { state: 'detached', timeout: 45000 })
  const elapsed = Math.round(performance.now() - start)
  const html = fs.readFileSync(output, 'utf8')
  const gap = await page.evaluate(() => Math.max(...window.gaps))
  console.log('HTML export', total, 'links (ms)', elapsed, 'longest frame (ms)', gap)
  const data = await page.evaluate((html) => {
    const d = new DOMParser().parseFromString(html, 'text/html')
    return {
      ids: [...d.querySelectorAll('h2')].map((h) => h.id),
      hrefs: [...d.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)),
    }
  }, html)
  assert.equal(new Set(data.ids).size, total + extra.length)
  assert.deepEqual(data.hrefs.slice(0, total), expected)
  assert.deepEqual(data.ids.slice(0, total), expected.toReversed())
  console.log('special ids and targets', data.ids.slice(total), data.hrefs.slice(total))
  assert.deepEqual(
    data.ids.slice(total),
    extra.map((row) => row[2]),
  )
  assert.deepEqual(
    data.hrefs.slice(total),
    extra.map((row) => row[2]),
  )
  assert(!html.includes('保密路径'))
  assert(!html.includes(dir))
  assert.equal(fs.readFileSync(file, 'utf8'), src)
  assert.deepEqual(errors, [])
  console.log('PASS local links sanitized, visible titles, old aliases and unique HTML targets')
} finally {
  await quit()
}
