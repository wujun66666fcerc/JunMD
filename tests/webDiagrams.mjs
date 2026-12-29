import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'web-diagrams-'))
const file = path.join(dir, '图例.md')
const graph = 'flowchart TD\n    A["客户端"] --> B["服务端"]\n    B <--> C["文件系统"]'
const fence = '```mermaid\n' + graph + '\n```'
const answer = '下面是运行流程。\n\n' + fence + '\n\n结束。'
const svg =
  '<svg aria-roledescription="flowchart-v2" viewBox="0 0 150 60"><text x="10" y="20">客户端</text><text x="10" y="50">服务端</text></svg>'
const rich = '<p>下面是运行流程。</p><div class="mermaid">' + svg + '</div><p>结束。</p>'
fs.writeFileSync(file, '开始\r\n\r\n')
const { page, delay, errors, shot, quit } = await launch([file], path.join(path.basename(dir), 'data'))
try {
  await page.waitForSelector('.paper.read')
  await page.keyboard.press('Control+e')
  await page.waitForSelector('.paper.live')
  const paste = async (plain, html) => {
    await page.keyboard.press('Control+End')
    await page.evaluate(
      ([plain, html]) => {
        const data = new DataTransfer()
        data.setData('text/plain', plain)
        data.setData('text/html', html)
        document.activeElement.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      },
      [plain, html],
    )
    await delay(350)
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    return fs.readFileSync(file, 'utf8')
  }
  const undo = async () => {
    await page.keyboard.press('Control+z')
    await delay(180)
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
    assert.equal(fs.readFileSync(file, 'utf8'), '开始\r\n\r\n')
  }
  for (const html of [
    rich.replace('<p>', '<p><strong>说明</strong>'),
    '<p><b>流程</b></p><pre><code class="language-markdown">' +
      answer.replaceAll('<', '&lt;') +
      '</code></pre>',
  ]) {
    const saved = await paste(answer, html)
    assert.ok(saved.includes(fence.replaceAll('\n', '\r\n')), saved)
    await page.waitForSelector('.diagram svg .node', { timeout: 10000 })
    assert.equal(await page.locator('.diagram svg .node').count(), 3)
    assert.equal(await page.locator('.diagram svg .flowchart-link').count(), 2)
    await shot('web-diagram')
    await undo()
  }
  const html =
    '<p><strong>流程</strong></p><div class="mermaid" data-source="' +
    graph.replaceAll('"', '&quot;').replaceAll('<', '&lt;') +
    '">' +
    svg +
    '</div>'
  const saved = await paste('流程\n客户端服务端文件系统', html)
  assert.ok(saved.includes(graph.replaceAll('\n', '\r\n')), saved)
  await page.waitForSelector('.diagram svg .node', { timeout: 10000 })
  await undo()
  const onlyCode = await paste(
    '网页图例',
    '<pre><code class="language-markdown">' + fence.replaceAll('<', '&lt;') + '</code></pre>',
  )
  assert.ok(onlyCode.includes(fence.replaceAll('\n', '\r\n')))
  await page.waitForSelector('.diagram svg .node')
  await undo()
  const image = await paste('客户端服务端', rich)
  assert.match(image, /!\[图表\]\(<img\/.*\.svg>\)/)
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0)
  await undo()
  const negative = await paste(
    '示例',
    '<pre><code class="language-text">' + graph.replaceAll('<', '&lt;') + '</code></pre>',
  )
  assert.match(negative, /```text/)
  assert.equal(await page.locator('.diagram').count(), 0)
  await undo()
  assert.deepEqual(errors, [])
  console.log('PASS webDiagrams: clipboard formats, Mermaid SVG, save CRLF and undo')
} finally {
  await quit()
}
