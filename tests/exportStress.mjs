import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { PDFDocument, PDFDict, PDFName, PDFHexString } from 'pdf-lib'

const dir = fs.mkdtempSync(path.join(root, 'stress-'))
const file = path.join(dir, '秋季观测.md')
console.log(dir)
const seq = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const pad = (n) => String(n).padStart(2, '0')
const math = (s) => '$$' + s + '$$'
const table = (w, h, prefix) =>
  [
    seq(w, (i) => '测点' + pad(i)),
    seq(w, () => ':---:'),
    ...seq(h, (r) => seq(w, (c) => prefix + pad(r) + 'C' + pad(c))),
  ]
    .map((c) => '|' + c.join('|') + '|')
    .join('\n')
const chart = (n, d) =>
  '~~~mermaid\nflowchart ' +
  d +
  '\n' +
  seq(n, (i) => ' A' + i + '[' + d + pad(i) + '站]').join(' --> ') +
  '\n~~~'
const lines = seq(
  265,
  (i) => 'const station' + (1000 + i) + ' = { x: ' + (i + 1) + ', y: ' + i * 2 + ' } // 样本' + (1000 + i),
)
lines.splice(38, 0, 'const longRoute = "' + seq(130, (i) => 'LEG' + (1000 + i)).join('/') + '"')
const src = [
  '# 秋季观测手册',
  '出发前先复核**东岸观测站**的风速和水位。夜间记录请沿蓝线返回。参见[观测日志](#观测日志)和[站点说明](https://example.org/route)。',
  '![测距图|165](原图.png) ![沿岸分布|240](sample.svg)',
  '## 推导与估计',
  '使用 $E=mc^2$ 和 $\\vec{v}=\\frac{d\\vec{r}}{dt}$ 估算。段末校验 FORM01',
  math('\\sum_{k=1}^{n}\\frac{\\sqrt{1+x_k^2}}{1+\\exp(-x_k)}=\\int_{0}^{\\infty}e^{-t^2}\\,dt\\tag{A1}'),
  math('\\begin{cases}\\frac{x^2-1}{x-1} & x\\ne 1 \\\\ 2 & x=1\\end{cases}'),
  math(
    '\\begin{aligned} \\nabla\\cdot\\mathbf E &= \\frac{\\rho}{\\varepsilon_0} \\\\ \\nabla\\cdot\\mathbf B &= 0 \\\\ \\nabla\\times\\mathbf E &= -\\frac{\\partial\\mathbf B}{\\partial t} \\end{aligned}',
  ),
  math(
    '\\begin{bmatrix}' +
      seq(4, (r) => seq(16, (c) => 'a_{' + (100 + r * 16 + c) + '}').join('&')).join('\\\\') +
      '\\end{bmatrix}',
  ),
  math(seq(48, (i) => '\\frac{x_{' + i + '}^2}{1+\\alpha_{' + i + '}}').join('+') + '=S\\tag{A2}'),
  '完成验证 FORM02',
  math('\\underbrace{a+b+\\cdots+z}_{26}\\xrightarrow[\\beta]{\\alpha}\\boxed{E=mc^2}'),
  math(
    '\\begin{aligned}\\lim_{x\\to 0}\\frac{\\sin x}x&=1 \\\\ \\binom{n}k&=\\frac{n!}{k!(n-k)!}\\end{aligned}',
  ),
  math('\\iint_D f(x,y)\\,dx\\,dy+\\sqrt[3]{x^3}+\\overline{z}+\\widehat{ABC}'),
  math('\\textcolor{red}{\\sum_{k=1}^n x_k} + \\textcolor{blue}{\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}}'),
  '附加验证 FORM03',
  math(
    '\\begin{aligned}' +
      seq(58, (i) => 'q_{' + (400 + i) + '}&=a+b_{' + (400 + i) + '}').join('\\\\') +
      '\\end{aligned}',
  ),
  '长式核验 FORM04',
  '## 分站记录',
  table(32, 42, 'R'),
  '跨页汇总 TABLE01',
  table(68, 3, 'W'),
  '末列复核 TABLE02',
  '## 设备连接',
  chart(18, 'LR'),
  '横向总览 GRAPH01',
  chart(24, 'TD'),
  '纵向总览 GRAPH02',
  '~~~mermaid\nsequenceDiagram\n participant A as 观测点\n participant B as 数据中心\n' +
    seq(18, (i) => ' A->>B: SEND' + (100 + i) + ' 发送记录\n B-->>A: ACK' + (100 + i) + ' 确认').join('\n') +
    '\n~~~',
  '回执 GRAPH03',
  '## 采样程序',
  '~~~js\n' + lines.join('\n') + '\n~~~',
  '程序末尾 CODEEND',
  '## 观测日志',
  ...seq(32, (i) =>
    [
      '### 第 ' + (i + 1) + ' 日 DAY' + (100 + i),
      '日出前校正设备，记录水位与温差。明暗和天气变化会影响读数。COAST' + (100 + i) + ' 复核完成。',
      ...(i % 4 === 0 ? ['![水域|225](原图.png)  中途检查 POINT' + (100 + i)] : []),
      '> 今日潮差 $h_{' + i + '}=a+b\\sin(\\omega t)$，留存原始记录。',
    ].join('\n\n'),
  ),
  '![垂直剖面|430](剖面.png)',
  '## 回程与整理',
  '经过三十二天的沿岸观测，我们把纸本记录、自动记录和影像放在一起比对。凌晨，岸边的雾常常遮住远处的浮标，若只看单张照片，很容易把雾中的灯光当成船只。对照前一小时的水位变化，再看相邻站点的读数，才知道哪些细小差异值得追查。' +
    '整理时请保留最初的观测记录，注明拍摄方向和时间。即使前后两次测量只差几分钟，近岸的短波也可能拉开两次读数。遇到这种情况，先复核原始数据，再考虑是否需要补测。',
  '按 **观测时间** 排列文件，用 `station_id` 关联站点。将 UTC 与本地时间写在不同的列里，并在页首注明时区。遇到缺测，请留下空白和说明，避免把缺失值记成零。',
  '1. 核对设备编号，保留原始照片。\n2. 记录需要再次确认的数据，附上核验依据。\n3. 在交班时说明异常读数与处理结果。',
  '末尾核验 TAIL999。[^1]',
  '[^1]: 样本版本 FOOT999',
]
  .join('\n\n')
  .replaceAll('\n', '\r\n')
fs.writeFileSync(file, src)
fs.copyFileSync('tests/sample.svg', path.join(dir, 'sample.svg'))
fs.writeFileSync(
  path.join(dir, '原图.png'),
  new Resvg(fs.readFileSync('tests/sample.svg'), { fitTo: { mode: 'width', value: 420 } }).render().asPng(),
)
fs.writeFileSync(
  path.join(dir, '剖面.png'),
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="230" height="2600">' +
      seq(
        26,
        (i) =>
          '<rect x="0" width="230" height="100" y="' +
          i * 100 +
          '" fill="' +
          (i % 2 ? '#4ca192' : '#245068') +
          '"/><text x="30" y="' +
          (i * 100 + 60) +
          '" font-size="36" fill="white">Depth ' +
          i +
          '</text>',
      ).join('') +
      '</svg>',
  )
    .render()
    .asPng(),
)
const profile = path.join(dir, 'work')
fs.mkdirSync(profile)
const note = (quote, kind, memo, color) => ({
  id: 'id-' + quote,
  at: 0,
  kind,
  quote,
  memo,
  color,
  tags: memo ? ['随访', '甲组'] : [],
})
const notes = [
  note('复核东岸观测站的风速', 'highlight', '东岸核验 <ok> & 详情\n保留下一行。', '#ffcf46'),
  note('蓝线返回', 'pen', '安全路线', '#66b6ff'),
  note('站点说明', 'pen', '链接笔记', '#66cd9a'),
  note('东岸观测站', 'pen', '重叠笔记', '#b7a0ff'),
  note(lines.slice(35, 43).join('\n'), 'highlight', '跨页批注', '#ffcf46'),
  note('夜间记录', 'memo', '夜间换班', '#b7a0ff'),
  note('水位。', 'highlight', '', '#66cd9a'),
  {
    ...note('图片 · 测距图', 'highlight', '图片笔记', '#f899b2'),
    pictures: [{ src: 'sample.svg' }],
    imagesOnly: true,
  },
  note('R12C24', 'pen', '表内笔记', '#66b6ff'),
  note('station1160', 'highlight', '代码笔记', '#ffcf46'),
  note('末尾核验', 'memo', '长文档尾注', '#66b6ff'),
  note('曾经存在的内容', 'memo', '待重连笔记', '#ffcf46'),
]
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    prefs: { theme: process.argv.includes('--dark') ? 'dark' : 'light' },
    records: { study: { id: 'study', name: path.basename(file), path: file, notes, tags: [], assets: [] } },
  }),
)
const { page, quit, errors } = await launch([file], path.relative(root, profile))
try {
  await page.waitForSelector('.paper.read h1', { timeout: 15000 })
  await page.waitForFunction(
    () => document.querySelectorAll('.diagram svg').length === 3 || document.querySelector('.diagramError'),
    null,
    { timeout: 25000 },
  )
  const problems = await page.locator('.formula small,.diagramError').allTextContents()
  assert.deepEqual(problems, [])
  if (process.argv.includes('--visual')) await (await import('./exportReading.mjs')).captureReading(page, dir)
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) =>
      m.op !== 'exportDestination'
        ? send(m)
        : chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { id: m.id, result: { path: window.target, hash: '' } } }),
          )
  })
  const marks = await page.locator('mark[data-note],.photo[data-note]').count()
  console.log('marks', marks)
  for (const withNotes of [false, true]) {
    for (const format of ['html', 'pdf', 'word']) {
      const output = path.join(
        dir,
        (withNotes ? 'notes' : 'plain') + '.' + (format === 'word' ? 'docx' : format),
      )
      await page.evaluate((file) => (window.target = file), output)
      await page.keyboard.press('Control+p')
      await page.waitForSelector('.exportChoices')
      const check = page.locator('.exportChoices input[type=checkbox]')
      assert(!(await check.isChecked()))
      if (withNotes) await check.check()
      const start = performance.now()
      await page.locator('[data-format=' + format + ']').click()
      await page.waitForFunction(
        () =>
          !document.querySelector('.exportChoices') || document.querySelector('.exportChoices [role=alert]'),
        null,
        { timeout: 120000 },
      )
      if (!fs.existsSync(output)) throw Error(await page.locator('.exportChoices [role=alert]').innerText())
      console.log(
        path.basename(output),
        Math.round(performance.now() - start),
        'ms',
        fs.statSync(output).size,
      )
      if (format === 'html') {
        const html = fs.readFileSync(output, 'utf8')
        assert.equal(html.includes('东岸核验'), withNotes)
        assert.equal(html.includes('<mark '), withNotes)
        assert.equal(html.includes('需重新关联的笔记'), withNotes)
        if (withNotes) {
          assert(html.includes('<details'))
          assert(!html.includes('mark.memo') && !html.includes('class="memo"'))
          assert.match(html, /<mark[^>]*class="pen"[^>]*>夜间记录/)
          assert(html.includes('待重连笔记'))
          assert(!html.includes('<ok>'))
        }
      }
      if (format === 'pdf') {
        const doc = await PDFDocument.load(fs.readFileSync(output))
        const comments = []
        for (const pg of doc.getPages()) {
          const annots = pg.node.Annots()
          for (let i = 0; i < (annots?.size() || 0); i++) {
            const item = annots.lookup(i, PDFDict)
            const body = item.lookup(PDFName.of('Contents'))
            if (body instanceof PDFHexString) comments.push(body.decodeText())
          }
        }
        assert(
          doc.getPages().some((p) => p.getWidth() > 1200 && p.getHeight() < 600),
          '横向流程图应独占宽页',
        )
        assert(
          doc.getPages().some((p) => p.getHeight() > 1200 && p.getWidth() < 800),
          '纵向流程图应完整保留',
        )
        if (withNotes)
          for (const n of notes)
            assert(
              comments.some((c) => c.includes(n.memo.split('\n')[0])),
              n.memo,
            )
        else assert.equal(comments.length, 0)
      }
    }
  }
  assert.equal(fs.readFileSync(file, 'utf8'), src)
  assert.deepEqual(errors, [])
  console.log('PASS mixed document and opt-in notes')
} finally {
  await quit()
}
