import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'export-'))
console.log(dir)
const file = path.join(dir, '骑行 & 观察.md')
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const source = [
  '# 湖畔骑行记录',
  '迎着晨光出发，**沿湖向北**。第二段见[路线安排](#路线安排)。[项目主页](https://example.org/?a=1&b=2)',
  '> 保持匀速，沿途注意补水。行内公式 $E=mc^2$',
  '## 路线安排',
  '| 路段 | 距离 | 用时 |\n|---|---:|---:|\n| 木桥 → 北岸 | 12 km | 40 分钟 |\n| 北岸 → 南堤 | 8 km | 25 分钟 |',
  '- 骑行前的准备\n  - 备好水壶\n  - 检查头盔',
  '- [x] 检查车灯\n- [ ] 带上雨衣',
  '~~~js\nconst speed = (km, minutes) => km * 60 / minutes\n~~~',
  '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$',
  '~~~mermaid\nflowchart LR\n A[木桥] --> B["北岸<br/>CycleRouteCheckpoint.beforeRide<br/>分组终点"] --> C[南堤]\n~~~',
  '![沿途|138](sample.svg) ![路线|138](地图.png)',
  '## 途中数据',
  '~~~text\n' +
    Array.from({ length: 68 }, (_, i) => 'track-' + (1000 + i) + ' km = ' + i).join('\n') +
    '\n~~~',
  '末段到达南堤。[^1]',
  '[^1]: 回程在公园门口集合。',
]
  .join('\n\n')
  .replaceAll('\n', '\r\n')
fs.copyFileSync('tests/sample.svg', path.join(dir, 'sample.svg'))
fs.writeFileSync(
  path.join(dir, '地图.png'),
  new Resvg(fs.readFileSync('tests/sample.svg'), { fitTo: { mode: 'width', value: 320 } }).render().asPng(),
)
fs.writeFileSync(file, source)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    records: {
      tour: {
        id: 'tour',
        path: file,
        name: path.basename(file),
        tags: [],
        notes: [
          {
            id: 'note',
            kind: 'memo',
            quote: '迎着晨光',
            at: 10,
            color: 'green',
            tags: [],
            memo: '私人备忘',
            pictures: [],
          },
        ],
        assets: [],
        codeZoom: { [source.replaceAll('\r', '').indexOf('~~~js')]: 110 },
      },
    },
  }),
)
const { page, quit, errors, shot, rpc } = await launch([file], path.relative(root, profile))
const dialog = page.getByRole('dialog', { name: '导出文档' })
const key = (k) => page.keyboard.press(k)
try {
  await page.waitForSelector('.paper.read h1')
  await page.waitForSelector('.diagram svg', { timeout: 10000 })
  const label = page.locator('.diagram foreignObject').filter({ hasText: '分组终点' })
  assert(
    await label.evaluate((el) => el.firstElementChild.scrollHeight <= el.height.baseVal.value + 1),
    '长标识符不能把末行挤出节点',
  )
  await page.locator('button.filename').click()
  const open = page.locator('.menu button').filter({ hasText: '导出…' })
  assert.equal(await open.count(), 1, '文件菜单缺少导出操作')
  await open.click()
  await dialog.waitFor()
  if (process.argv.includes('--layout')) await shot('export-dialog')
  await key('Escape')
  await dialog.waitFor({ state: 'detached' })
  // Simulate only path selection. The renderers and atomic disk writes are real.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'exportDestination') return send(m)
      window.chosen = m
      chrome.webview.dispatchEvent(
        new MessageEvent('message', { data: { id: m.id, result: window.destination } }),
      )
    }
  })
  async function run(format, ext = format, filename = format + '.' + ext, hash = '') {
    const output = path.join(dir, filename)
    await page.evaluate(
      (d) => {
        window.destination = d
        window.chosen = null
      },
      filename ? { path: output, hash } : null,
    )
    await key('Control+p')
    await dialog.waitFor()
    const start = performance.now()
    await dialog.locator('[data-format="' + format + '"]').click()
    await page.waitForFunction(
      () =>
        window.chosen &&
        (!document.querySelector('.exportChoices') ||
          document.querySelector('.exportChoices [role=alert]') ||
          !window.destination),
      null,
      { timeout: 45000 },
    )
    const chosen = await page.evaluate(() => window.chosen)
    assert.equal(chosen.ext, ext)
    if (!filename || (await dialog.isVisible())) {
      if (filename) console.log(await dialog.locator('[role=alert]').innerText())
      return null
    }
    console.log(format, Math.round(performance.now() - start), 'ms', fs.statSync(output).size, 'bytes')
    return output
  }
  assert.equal(await run('pdf', 'pdf', ''), null)
  await key('Escape')
  const html = fs.readFileSync(await run('html'), 'utf8')
  assert.match(html, /迎着晨光/)
  assert.match(html, /data:image\/svg\+xml;base64,/)
  assert.match(html, /data:font\/woff2;base64,/)
  assert.match(html, /--code-zoom:\s*1.1/)
  assert.match(html, /href="#路线安排"/)
  assert.match(html, /href="https:\/\/example.org\/\?a=1&amp;b=2"/)
  assert.doesNotMatch(
    html,
    /私人备忘|<script|data-path=|junmd\.(?:test|local)|复制代码|编辑图表源码|data-source=|<button|contenteditable/i,
  )
  assert(!html.includes(dir))
  const pdf = await run('pdf')
  const bytes = fs.readFileSync(pdf).toString('latin1')
  assert.match(bytes, /^%PDF-/)
  assert.match(bytes, /\/Type\s*\/Font\b/)
  assert.match(bytes, /\/Subtype\s*\/Image\b/)
  assert.doesNotMatch(bytes, /\/Encrypt\b/)
  const editable = await run('word', 'docx')
  assert(editable)
  function wordStructure(name) {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $z=[IO.Compression.ZipFile]::OpenRead((Join-Path (Get-Location) '${name}'))
 try {
 $r=New-Object IO.StreamReader($z.GetEntry("word/document.xml").Open())
 $x=[xml]$r.ReadToEnd()
 $r.Dispose()
 @($x.GetElementsByTagName("w:drawing")).Count
 @($x.GetElementsByTagName("w:tbl")).Count
 @($x.GetElementsByTagName("m:oMath")).Count
 @($x.GetElementsByTagName("m:nary")).Count
 @($x.GetElementsByTagName("m:f")).Count
 @($x.GetElementsByTagName("v:group")).Count
 @($x.GetElementsByTagName("undefined")).Count
 $x.DocumentElement.InnerText.Contains("track-1067")
 @($x.GetElementsByTagName("m:rad")).Count
 @($x.GetElementsByTagName("m:m")).Count
 @($x.GetElementsByTagName("m:eqArr")).Count
 $x.OuterXml.Contains('0000ff')
 if($x.DocumentElement.InnerText.Contains("track-1067")){
   $lead=@($x.GetElementsByTagName("w:p") | Where-Object { $_.InnerText -eq "骑行前的准备" })
   if ($lead.Count -ne 1 -or $lead[0].GetElementsByTagName("w:keepNext").Count -ne 1 -or $lead[0].GetElementsByTagName("w:keepNext")[0].val -eq 'false') { throw "List lead can be stranded" }
   $node=@($x.GetElementsByTagName("w:txbxContent") | Where-Object { $_.InnerText.Contains("分组终点") })
   if ($node.Count -ne 1 -or $node[0].GetElementsByTagName("w:br").Count -ne 2) { throw "Multiline label lost" }
 }
 if($x.DocumentElement.InnerText.Contains("ReceiptService")){
   if (@($x.GetElementsByTagName("v:oval") | Where-Object { $_.fillcolor -eq '#333333' }).Count -ne 2) { throw "Missing number badges" }
   if (@($x.GetElementsByTagName("v:rect") | Where-Object { $_.fillcolor -eq '#000000' -and $_.filled -eq 't' }).Count) { throw "Opaque group" }
 }
 @($z.Entries|Where-Object {$_.FullName -like 'word/media/*' -and $_.Length}).Count
 }finally{$z.Dispose()}
 `,
      ],
      { cwd: dir, encoding: 'utf8', windowsHide: true },
    )
      .trim()
      .split(/\s+/)
  }
  const check = wordStructure('word.docx')
  assert.deepEqual(check.slice(0, 8), ['2', '1', '2', '1', '1', '1', '0', 'True'])
  assert.equal(check.at(-1), '3')
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  await assert.rejects(rpc('export', { path: file, format: 'html', content: html }), /扩展名/)
  const prior = fs.readFileSync(pdf)
  assert.equal(await run('pdf'), null)
  assert.match(await dialog.locator('[role=alert]').innerText(), /更改|变化/)
  assert.deepEqual(fs.readFileSync(pdf), prior)
  await key('Escape')
  const hash = createHash('sha256').update(prior).digest('hex').toUpperCase()
  assert.equal(await run('pdf', 'pdf', 'pdf.pdf', hash), pdf)
  await key('Control+n')
  await page.waitForSelector('.paper.live')
  await page.keyboard.insertText('草稿甲')
  await key('Control+/')
  await page.waitForSelector('.writer')
  await key('Control+End')
  await page.keyboard.insertText('草稿乙')
  const draft = fs.readFileSync(await run('html', 'html', 'draft.html'), 'utf8')
  assert(draft.includes('草稿甲草稿乙') && !draft.includes('湖畔骑行记录'))
  await page.locator('.writer').focus()
  await key('Control+z')
  assert.equal(await page.locator('.writer').inputValue(), '草稿甲')
  await key('Control+End')
  const png = fs.readFileSync(path.join(dir, '地图.png')).toString('base64')
  await page.keyboard.insertText('![草图](data:image/png;base64,' + png + ')')
  const inline = fs.readFileSync(await run('html', 'html', 'inline.html'), 'utf8')
  assert(inline.includes('src="data:image/png;base64,' + png + '"'))
  await page.locator('.writer').focus()
  await key('Control+a')
  await page.keyboard.insertText('![缺图](missing.png)')
  assert.equal(await run('html', 'html', 'missing.html'), null)
  assert.match(await dialog.locator('[role=alert]').innerText(), /图片/)
  assert(!fs.existsSync(path.join(dir, 'missing.html')))
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  await key('Escape')
  await page.locator('.writer').focus()
  await key('Control+a')
  await page.keyboard.insertText('$$\\unknowncommand{x}$$')
  assert.equal(await run('word', 'docx', 'bad.docx'), null)
  assert.match(await dialog.locator('[role=alert]').innerText(), /公式/)
  assert(!fs.existsSync(path.join(dir, 'bad.docx')))
  await key('Escape')
  if (process.argv.includes('--layout')) {
    await page.getByRole('button', { name: '阅读偏好' }).click()
    await page.getByRole('button', { name: '深色' }).click()
    await key('Escape')
    await page.getByRole('button', { name: '左右分栏' }).click()
    await page.setViewportSize({ width: 850, height: 600 })
    if (!(await page.locator('.active .writer').count())) await key('Control+/')
    await page.waitForSelector('.active .writer')
    const columns = Array.from({ length: 12 }, (_, i) => '数据列' + (i + 1))
    const table = [
      columns,
      columns.map(() => '---'),
      ...Array.from({ length: 63 }, (_, i) => columns.map((_, n) => 'R' + (100 + i) + 'c' + (n + 10))),
    ]
      .map((r) => '|' + r.join('|') + '|')
      .join('\n')
    const formula = '$' + Array.from({ length: 36 }, (_, i) => 'x_{' + i + '}').join('+') + '=y$'
    const paragraphs = [
      '# 独立分区',
      '这是第二个文档。<script>alert(1)</script> [本地引用](C:/Private/secret.md)',
      formula,
      '$' + formula + '$',
      table,
      '最后一段 END',
    ]
    await page.locator('.active .writer').focus()
    await key('Control+a')
    await page.keyboard.insertText(paragraphs.join('\n\n'))
    const dark = fs.readFileSync(await run('html', 'html', 'dark.html'), 'utf8')
    assert.match(dark, /data-theme="dark"/)
    assert.doesNotMatch(dark, /湖畔骑行记录|C:\/Private|<script>/)
    assert(await run('pdf', 'pdf', 'dark.pdf'))
    assert(await run('word', 'docx', 'wide.docx'))
    console.log('PASS dark theme and split pane')
    const math = [
      '# 数学笔记',
      '行内 $x_i^2$，彩色 $\\textcolor{blue}{x^2+1}$，向量 $\\bm{v}$。',
      '$$\\begin{bmatrix}a & b \\\\ c & d\\end{bmatrix}$$',
      '$$\\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases}$$',
      '$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$',
      '$$x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}\\tag{1}$$',
      '$$\\begin{aligned} a&=1 \\\\ b&=2 \\end{aligned}$$',
      '| 模型 | 表达式 |\n|---|---|\n| 圆面积 | $\\pi r^2$ |',
      '~~~mermaid\nsequenceDiagram\n box transparent Receipts\n participant ReceiptService\n end\n autonumber\n Alice->>ReceiptService: 早上好\n ReceiptService-->>Alice: 你好\n~~~',
    ]
    await page.locator('.active .writer').focus()
    await key('Control+a')
    await page.keyboard.insertText(math.join('\n\n'))
    assert(await run('html', 'html', 'math.html'))
    assert(await run('pdf', 'pdf', 'math.pdf'))
    assert(await run('word', 'docx', 'math.docx'))
    assert.deepEqual(wordStructure('math.docx'), [
      '0',
      '1',
      '9',
      '1',
      '2',
      '1',
      '0',
      'False',
      '1',
      '2',
      '1',
      'True',
      '0',
    ])
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS reading layout, PDF, native Word formulas, offline HTML, cancellation, conflict, unsaved source, undo, missing image',
  )
} finally {
  await quit()
}
