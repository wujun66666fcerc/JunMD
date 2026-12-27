import fs from 'node:fs'
import path from 'node:path'
import { strict as assert } from 'node:assert'
import { launch, root, traceGrip } from './driver.mjs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { requireClipboardBackup } from './qaRuntime.mjs'

requireClipboardBackup(import.meta.url)
const dir = fs.mkdtempSync(path.join(root, 'run-'))
const profile = path.join(path.basename(dir), 'data')
const file = (name) => path.join(dir, name)
const read = (f) => fs.readFileSync(f, 'utf8')
const source = [
  '# 研究记录',
  '',
  '前面不复制 问题一 **重点**',
  '',
  '![截图一](A.png)',
  '',
  '问题二 *内容*',
  '',
  '![截图二](B.png)',
  '',
  '选区外的文字',
  '',
  '## 表达式',
  '',
  '计算 $x^2+1$ 和 $\\frac{a}{b}$',
  '',
  '$$',
  '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}',
  '$$',
  '',
  '|项目|数量|',
  '|:---|---:|',
  '|数据|9|',
  '',
  '~~~python',
  'print("中文")',
  '~~~',
  '',
  '~~~mermaid',
  'flowchart LR',
  ' A[开始] --> B[结束]',
  '~~~',
  '',
  '~~~mermaid',
  'sequenceDiagram',
  '  A->>B: Hello',
  '~~~',
  '',
  '## 链接',
  '',
  '[盘符](' +
    file('A.png') +
    ') [相对](A.png) [文件地址](file:///' +
    file('A.png').replaceAll('\\', '/') +
    ') [丢失](不存在.png)',
  '',
  '![[A.png]]',
  '',
  '### 第三节',
  '',
  '- [x] 已经完成',
  '',
  '**其余内容。**后续段落',
  '',
  '',
  '附注[^x]',
  '',
  '[^x]: 说明',
].join('\n')
const f1 = file('01 项目 研究.md'),
  f2 = file('02 记录.md'),
  f3 = file('03 第三篇.md')
const long = Array.from(
  { length: 60 },
  (_, i) => '## 章节 ' + (i + 1) + '\n\n这是定位测试第 ' + i + ' 段。\n\n',
).join('')
fs.writeFileSync(f1, source)
fs.writeFileSync(f2, '# 第二篇\n\n可供标记的原句。\n\n' + long)
fs.writeFileSync(f3, '# 第三篇\n\n外部测试\n\n')
const ps = (cmd) =>
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-STA',
      '-Command',
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms,System.Drawing; ' +
        cmd,
    ],
    { encoding: 'utf8' },
  ).trim()
ps(
  ['A', 'B']
    .map(
      (n, i) =>
        '$b=New-Object Drawing.Bitmap 450,125; $g=[Drawing.Graphics]::FromImage($b);$g.Clear([Drawing.Color]::' +
        (i ? 'Lavender' : 'Honeydew') +
        ");$g.DrawString('JunMD " +
        n +
        '  ' +
        (i + 1) +
        "  小字 123', [Drawing.Font]::new('Microsoft YaHei',18),[Drawing.Brushes]::Black,30,40);$b.Save('" +
        file(n + '.png') +
        "',[Drawing.Imaging.ImageFormat]::Png);$g.Dispose();$b.Dispose()",
    )
    .join(';'),
)
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'image/png')
  res.end(fs.readFileSync(file('B.png')))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const url = 'http://127.0.0.1:' + server.address().port + '/test.png'
let app, page, delay, rpc, shot
async function start(args) {
  app = await launch(args, profile)
  ;({ page, delay, rpc, shot } = app)
  await page.waitForSelector('.paper')
}
const count = (sel) => page.locator(sel).count()
const button = (label) => page.getByRole('button', { name: label, exact: true }).first()
const click = async (label) => {
  await button(label).click()
  await delay(100)
}
const key = async (s) => {
  await page.keyboard.press(s)
  await delay(110)
}
const show = async (file) => {
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    file,
  )
  await delay(350)
}
const point = async (file) => {
  await show(file)
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(file))
}
const text = () => ps('[Windows.Forms.Clipboard]::GetText()')
const check = (a, msg) => {
  assert.ok(a, msg)
  console.log('PASS', msg)
}
const reload = async () => {
  await delay(550)
  await app.quit()
  await start([])
}
const select = async (sel, a, b) => {
  await page
    .locator(sel)
    .first()
    .evaluate(
      (n, [a, b]) => {
        const r = document.createRange()
        r.setStart(n.firstChild, a)
        r.setEnd(n.firstChild, b)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(r)
        n.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      },
      [a, b],
    )
  await delay(160)
}
const screenshot = async (n) => {
  ps(
    "$b=[Drawing.Bitmap]::new('" +
      file(n + '.png') +
      "');[Windows.Forms.Clipboard]::SetImage($b);$b.Dispose()",
  )
  await key('Control+v')
  await delay(420)
}
try {
  await start([f1])
  await page.waitForSelector('.diagram svg', { timeout: 10000 })
  await delay(600)
  await shot('rich')
  check(
    (await count('.diagram svg')) === 2 &&
      (await count('.katex')) === 3 &&
      (await count('.hljs-built_in')) > 0 &&
      (await count('table')) === 1,
    '01 math, table, highlighting and two diagrams',
  )
  check(
    (await page
      .locator('img')
      .first()
      .evaluate((n) => n.naturalWidth)) === 450,
    '02 local image decoded',
  )
  check((await count('.footnotes')) > 0, '01 footnote')
  console.log('bold', await page.locator('.rendered strong').allTextContents())
  check(read(f1) === source, 'read did not change source')
  for (const mode of ['阅读', '编辑']) {
    if (mode === '编辑') await key('Control+e')
    for (const label of ['盘符', '相对', '文件地址']) {
      await page
        .getByText(label, { exact: true })
        .first()
        .click({ modifiers: mode === '编辑' ? ['Control'] : [] })
      await page.waitForSelector('.lightbox img')
      assert.equal(await page.locator('.lightbox img').evaluate((n) => n.naturalWidth), 450)
      await key('Escape')
    }
    await page.getByText('丢失', { exact: true }).click({ modifiers: mode === '编辑' ? ['Control'] : [] })
    await page.waitForSelector('dialog')
    assert((await page.locator('dialog').innerText()).includes(file('不存在.png')))
    await click('取消')
  }
  check(true, '06 drive, relative, file URIs and failure paths, all modes')
  await key('Control+e')
  await page.locator('.photo img').first().dblclick()
  const viewer = page.locator('.lightbox img')
  await viewer.dblclick()
  await viewer.click({ button: 'right' })
  await page.locator('.menu').getByText('复制图片').click()
  await page.locator('.toast').filter({ hasText: '已复制图片' }).waitFor()
  assert.deepEqual(await rpc('clipFiles'), [file('A.png')])
  check(
    ps('$b=[Windows.Forms.Clipboard]::GetImage(); "$($b.Width)x$($b.Height)"') === '450x125',
    '03 viewer menu copies the original PNG and full-size bitmap',
  )
  await key('Escape')
  assert.equal(read(f1), source)
  await page.locator('.photo img').first().click()
  await delay(220)
  console.log('selection count', await count('.photo.selected'))
  await key('Control+c')
  console.log('image formats', ps('[Windows.Forms.Clipboard]::GetDataObject().GetFormats($false)'))
  check((await rpc('clipFiles')).length === 1, '03 single picture')
  await page.evaluate(() => {
    const a = document.querySelectorAll('.paper section')
    const r = document.createRange()
    r.setStart(a[1].querySelector('p').firstChild, 6)
    r.setEndAfter(a[4])
    getSelection().removeAllRanges()
    getSelection().addRange(r)
  })
  await key('Control+c')
  const selection = text()
  console.log('selection', selection)
  check(
    selection.includes('问题一') &&
      selection.includes('问题二') &&
      !selection.includes('选区外') &&
      !selection.includes('前面') &&
      (await rpc('clipFiles')).length === 2,
    '03 selected text and two high-resolution images',
  )
  await key('Control+a')
  await key('Control+c')
  check((await rpc('clipFiles')).length === 3 && text().includes('第三节'), '03 full document')
  await key('Control+e')
  await page.locator('.rendered p').first().click()
  await delay(180)
  console.log(
    'editing',
    await page.evaluate(() => [
      document.activeElement.tagName,
      !!document.querySelector('.writer'),
      getSelection().toString().length,
      document.querySelector('.toast')?.innerText,
    ]),
  )
  await key('End')
  await page.keyboard.insertText('新输入中文')
  await key('Control+s')
  await delay(250)
  console.log('word count', await page.locator('.wordCount').innerText())
  check(read(f1).includes('新输入中文'), '01 edit and Ctrl+S')
  await key('Control+e')
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(f1))
  await point(f2)
  await point(f3)
  await page
    .locator('.treeRow:not(.db)')
    .nth(1)
    .click({ modifiers: ['Control'] })
  await page
    .locator('.treeRow:not(.db)')
    .nth(2)
    .click({ modifiers: ['Control'] })
  await click('复制文件')
  check(
    JSON.stringify(await rpc('clipFiles')) === JSON.stringify([f3, f2, f1]),
    '07 ordered CF_HDROP incl spaces',
  )
  await click('复制完整路径')
  check(text().split(/\r?\n/).length === 3, '07 ordered paths')
  await show(f2)
  await select('.paper p', 0, 8)
  await click('荧光笔')
  await page.locator('mark.highlight').first().click()
  await page.locator('.bubble textarea').fill('不能带走的私人心得')
  await page.locator('.bubble input').fill('复习')
  await click('完成')
  await key('Control+a')
  await key('Control+c')
  // Both assertions must inspect the same clipboard snapshot. A second
  // PowerShell launch leaves time for an unrelated application to copy.
  const copied = text()
  check(!copied.includes('私人心得') && copied.includes('原句'), '08 clipboard omits note')
  await click('阅读偏好')
  await click('暖黄')
  await page.locator('input[type=range]').nth(1).fill('20')
  await page.locator('.top').click({ position: { x: 2, y: 3 } })
  await click('左右分栏')
  await page.locator('.pane').nth(1).locator('.paper h1').click()
  const left = page.locator('.pane .scroll').first()
  await left.hover()
  await page.mouse.wheel(0, 1500)
  await delay(400)
  const scroll = await left.evaluate((n) => n.scrollTop)
  await page
    .locator('.treeRow:not(.db)')
    .filter({ hasText: path.basename(f3) })
    .click()
  await delay(500)
  await shot('split')
  check(
    scroll > 200 &&
      (await left.evaluate((n) => n.scrollTop)) === scroll &&
      (await page.locator('.pane h1').allTextContents()).join() === '第二篇,第三篇',
    '04 focus and wheel independent',
  )
  await reload()
  await delay(600)
  check(
    (await page.locator('.pane h1').allTextContents()).join() === '第二篇,第三篇' &&
      Math.abs((await leftAfter()) - scroll) < 30,
    '08 restore split and position',
  )
  function leftAfter() {
    return page
      .locator('.pane .scroll')
      .first()
      .evaluate((n) => n.scrollTop)
  }
  check(
    await page.evaluate(
      () =>
        getComputedStyle(document.documentElement).getPropertyValue('--size') === '20px' &&
        document.documentElement.dataset.theme === 'warm',
    ),
    '08 theme and font',
  )
  await key('Control+Shift+f')
  await page.locator('[aria-label="标签"]').selectOption('复习')
  await page.locator('.results button').filter({ hasText: '私人心得' }).first().click()
  const located = page.locator('.active .paper mark[data-note]').first()
  await located.waitFor()
  await delay(150)
  check((await count('.bubble')) === 0, '08 note result only navigates')
  await located.click()
  await page.waitForSelector('.bubble')
  check(
    (await page.locator('.bubble textarea').inputValue()) === '不能带走的私人心得',
    '08 find notes by tag',
  )
  await click('完成')
  await show(f3)
  await key('Control+e')
  await page.locator('.active .paper p').first().click()
  await key('End')
  await page.keyboard.insertText('本地修改')
  fs.writeFileSync(f3, '# 外部内容\n\n完全不同')
  await delay(2400)
  await shot('conflict')
  check(read(f3).includes('完全不同') && (await count('.problem')) === 1, '09 conflict blocked')
  await click('对比版本')
  await page.locator('.compare [aria-label="磁盘版本"]').filter({ hasText: '完全不同' }).waitFor()
  check(
    (await page.locator('.compare [aria-label="当前修改"]').textContent()).includes('本地修改') &&
      (await page.locator('.compare [aria-label="磁盘版本"]').textContent()).includes('完全不同'),
    '09 compare both versions',
  )
  await click('采用磁盘版本')
  await click('确定')
  await delay(200)
  await page.locator('.active .paneTitle [aria-label="关闭分区"]').click()
  const capture = file('截图粘贴.md')
  fs.writeFileSync(capture, '# 粘图测试\n\n问题一')
  await point(capture)
  await key('Control+e')
  await page.locator('.paper p').first().click()
  await key('End')
  await screenshot('A')
  await screenshot('B')
  await shot('pasted')
  check((await count('.photo img')) === 2, '02 two consecutive clipboard screenshots')
  await page.locator('.photo img').first().click()
  const handle = await page.locator('[data-corner=se]').first().boundingBox()
  await traceGrip(page)
  await page.evaluate(() => {
    window.resizeTrace = []
    for (const type of [
      'pointerdown',
      'pointercancel',
      'gotpointercapture',
      'pointerup',
      'lostpointercapture',
      'blur',
    ])
      window.addEventListener(
        type,
        (e) =>
          window.resizeTrace.push([
            type,
            document.hasFocus(),
            e.target.dataset?.corner ?? e.target.className,
            document.querySelector('.photo')?.style.width,
          ]),
        { once: true, capture: type !== 'blur' },
      )
  })
  await page.mouse.move(handle.x + 6, handle.y + 6)
  await page.mouse.down()
  await page.mouse.move(handle.x - 110, handle.y - 20, { steps: 10 })
  await page.mouse.up()
  await key('Control+s')
  await delay(450)
  console.log('Image resize events', JSON.stringify(await page.evaluate(() => window.resizeTrace)))
  if (!/\|\d+\]/.test(read(capture)))
    console.error('Resize pointer history', JSON.stringify(await page.evaluate(() => window.gripTrace)))
  check(/\|\d+\]/.test(read(capture)), '02 resize persisted')
  await rpc('copy', { text: url })
  await key('Control+v')
  await page.waitForSelector('.photo[data-src^="http"]')
  await delay(450)
  await page.locator('.photo[data-src^="http"] img').click({ button: 'right' })
  await click('保存到本地')
  await delay(400)
  await key('Control+s')
  server.close()
  check(
    !read(capture).includes('http') &&
      fs.readdirSync(file('img')).length === 1 &&
      read(capture).includes('A.png') &&
      read(capture).includes('B.png'),
    '02 network image localized',
  )
  await reload()
  await delay(350)
  check(
    await page
      .locator('.photo img')
      .evaluateAll(
        (els) => els.length === 3 && els.every((n) => n.naturalWidth === 450) && els[0].width < 420,
      ),
    '02 original resolution offline after reopening',
  )
  check(!app.errors.length, 'window error check')
  console.log('DONE', dir)
} catch (e) {
  console.error(e)
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-500))
    await shot('failure')
  }
  process.exitCode = 1
} finally {
  server.close()
  await app?.quit()
}
