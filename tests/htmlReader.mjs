import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'html-reader-'))
const profile = path.join(path.basename(dir), 'data')
const htmlFile = path.join(dir, 'interactive-demo.html')

fs.writeFileSync(
  path.join(dir, 'demo.css'),
  'body{font-family:Segoe UI,sans-serif;padding:28px;line-height:1.7} .tab{padding:6px 12px;margin-right:6px;cursor:pointer} .panel{margin-top:12px;padding:12px;border:1px solid #d0d7de;border-radius:8px}',
)
fs.writeFileSync(
  path.join(dir, 'demo.js'),
  `document.addEventListener('DOMContentLoaded',()=>{
    let count = 0;
    const btn = document.getElementById('inc');
    const out = document.getElementById('count');
    btn.addEventListener('click',()=>{ count++; out.textContent = String(count); });
    document.querySelectorAll('[data-tab]').forEach(tab=>{
      tab.addEventListener('click',()=>{
        document.querySelectorAll('.panel').forEach(p=>p.hidden = p.id !== tab.dataset.tab);
      });
    });
    const probe = document.getElementById('isolation');
    let parentBlocked = true;
    try { if (window.parent && window.parent !== window && window.parent.document) parentBlocked = false; } catch {}
    let rpcReplied = false;
    try {
      if (window.chrome && window.chrome.webview) {
        window.chrome.webview.addEventListener('message', (e) => {
          if (e.data && e.data.id === 999991) rpcReplied = true;
        });
        window.chrome.webview.postMessage({ id: 999991, op: 'boot' });
      }
    } catch {}
    setTimeout(() => {
      probe.textContent = (parentBlocked && !rpcReplied) ? 'ISOLATED' : 'UNSAFE';
    }, 150);
  });`,
)
fs.writeFileSync(
  htmlFile,
  `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>交互式示例</title><link rel="stylesheet" href="./demo.css"></head>
<body>
  <h1>交互式网页标题</h1>
  <p id="intro">这是一段可用于批注测试的 HTML 正文，支持网页交互与划线笔记。</p>
  <p>先标出<span id="first">第一处文字</span>，再给<strong id="second">第二处文字</strong>划线。</p>
  <p>安全状态：<strong id="isolation">checking</strong></p>
  <button id="inc">点击计数</button> <span id="count">0</span>
  <a href="https://example.org/manual">手册</a>
  <h2>选项卡区域</h2>
  <div>
    <button class="tab" data-tab="p1">标签一</button>
    <button class="tab" data-tab="p2">标签二</button>
  </div>
  <div id="p1" class="panel">默认显示的第一页内容。</div>
  <div id="p2" class="panel" hidden>隐藏的第二页交互关键字。</div>
  <script src="./demo.js"></script>
</body>
</html>`,
)

const original = fs.readFileSync(htmlFile)
let app
try {
  app = await launch([htmlFile], profile)
  const { page, delay, shot, errors } = app
  await page.locator('.htmlFrame').waitFor({ timeout: 10000 })
  await delay(700)

  const frame = page.frameLocator('.htmlFrame')
  await frame.locator('#isolation').waitFor()
  assert.equal(await page.locator('.docBadge').count(), 0)
  await frame.getByText('手册').click({ button: 'right' })
  await page.getByText('在系统浏览器打开', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(
    await frame.locator('#isolation').innerText(),
    'ISOLATED',
    'HTML iframe must stay isolated from host RPC',
  )

  // Verify real webpage interactivity: click counter & tab switching.
  await frame.locator('#inc').click()
  await frame.locator('#inc').click()
  assert.equal(await frame.locator('#count').innerText(), '2')
  await frame.locator('[data-tab="p2"]').click()
  assert.equal(await frame.locator('#p2').isVisible(), true)
  assert.ok((await frame.locator('#p2').innerText()).includes('隐藏的第二页交互关键字'))

  // Verify read-only protections.
  assert.equal(await page.locator('.sourceToggle').count(), 0)
  assert.equal(await page.locator('.saveDot').count(), 0)

  // Verify outline extracted from HTML headings.
  await page.waitForFunction(() => document.querySelectorAll('.outline .heading').length >= 2)

  const selectText = async (selector) => {
    const target = app.page.frameLocator('.htmlFrame').locator(selector)
    await target.selectText()
    await target.dispatchEvent('mouseup')
    await app.page.locator('.annotator').waitFor({ timeout: 5000 })
  }
  await selectText('#intro')
  await frame.locator('body').click({ position: { x: 9, y: 8 } })
  assert(await frame.locator('body').evaluate(() => window.getSelection().isCollapsed))
  await page.locator('.annotator').waitFor({ state: 'detached', timeout: 1000 })
  await selectText('#intro')
  await frame.locator('#intro').evaluate(() => window.getSelection().removeAllRanges())
  await page.locator('.annotator').waitFor({ state: 'detached', timeout: 1000 })
  console.log('PASS HTML selection toolbar dismisses on blank click and selection removal')
  // Plain marks must be painted before opening a memo or reloading the page.
  const toolbar = page.locator('.annotator')
  const mark = 'mark.junmd-mark[data-note]'
  for (const [selector, label, kind] of [
    ['#first', '荧光笔', 'highlight'],
    ['#second', '记号笔', 'pen'],
  ]) {
    await selectText(selector)
    const start = performance.now()
    await toolbar.getByLabel(label).click()
    const painted = frame.locator(`${selector} ${mark}.${kind}`)
    await painted.waitFor({ timeout: 1000 })
    console.log('HTML', label, 'click to visible (ms)', Math.round(performance.now() - start))
    assert.equal(await painted.innerText(), await frame.locator(selector).innerText())
    assert(await painted.evaluate((el) => window.getSelection().isCollapsed))
    if (kind === 'highlight')
      assert.notEqual(
        await painted.evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgba(0, 0, 0, 0)',
      )
    else assert.match(await painted.evaluate((el) => getComputedStyle(el).boxShadow), /inset/)
  }
  assert.equal(await frame.locator('#count').innerText(), '2')
  assert.equal(await page.locator('.bubble').count(), 0)
  const second = frame.locator(`#second ${mark}`)
  await second.click()
  const bubble = page.locator('.bubble')
  await bubble.getByLabel('天蓝').click()
  await frame.locator(`#second ${mark}[style*="#66b6ff"]`).waitFor({ timeout: 1000 })
  await bubble.getByLabel('荧光笔').click()
  await frame.locator(`#second ${mark}.highlight`).waitFor({ timeout: 1000 })
  await bubble.getByLabel('记号笔').click()
  await frame.locator(`#second ${mark}.pen`).waitFor({ timeout: 1000 })
  await bubble.locator('.primary').click()
  await shot('html-marks')

  await selectText('#intro')
  await page.locator('.annotator .writeMemo').click()
  const preview = await frame.locator(`#intro ${mark}.highlight`).elementHandle({ timeout: 1000 })
  await page.locator('.bubble textarea').fill('HTML 交互页心得笔记')
  await page.locator('.bubble .primary').click()
  await delay(600)

  assert(await preview.evaluate((el) => el.isConnected), 'memo edits should preserve the painted text')
  assert.equal(await frame.locator(mark).count(), 3)
  assert.ok((await page.locator('.htmlSideNotes').innerText()).includes('HTML 交互页心得笔记'))

  // In-HTML search via Ctrl+F.
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找当前 HTML').fill('第二页交互关键字')
  await delay(500)
  assert.equal(await page.locator('.find small[role="status"]').innerText(), '1 / 1')
  await page.keyboard.press('Escape')

  // Global search finds HTML body text.
  await page.keyboard.press('Control+Shift+f')
  await page.getByLabel('搜索文档、摘录与心得').fill('点击计数')
  await delay(700)
  assert.ok((await page.locator('.global .results').innerText()).includes('interactive-demo.html'))
  await page.keyboard.press('Escape')

  await shot('html-reader')
  assert.deepEqual(errors, [])

  // Restart and confirm note persistence and re-highlighting.
  await app.quit()
  app = await launch([], profile)
  await app.page.locator('.htmlFrame').waitFor({ timeout: 10000 })
  await app.delay(700)
  const frame2 = app.page.frameLocator('.htmlFrame')
  await frame2.locator(`#intro ${mark}`).waitFor({ timeout: 5000 })
  assert.equal(await frame2.locator(`#first ${mark}.highlight`).innerText(), '第一处文字')
  assert.equal(await frame2.locator(`#second ${mark}.pen`).innerText(), '第二处文字')
  assert.ok((await app.page.locator('.htmlSideNotes').innerText()).includes('HTML 交互页心得笔记'))
  await frame2.locator(`#second ${mark}`).click()
  await app.page.getByText('重新关联', { exact: true }).click()
  await selectText('h2')
  await app.page.getByText('关联到此处', { exact: true }).click({ timeout: 3000 })
  await frame2.locator(`h2 ${mark}.pen`).waitFor({ timeout: 1000 })
  assert.equal(await frame2.locator(`#second ${mark}`).count(), 0)
  assert.deepEqual(fs.readFileSync(htmlFile), original)
  assert.equal(app.errors.length, 0, 'no page errors: ' + app.errors.join('; '))
  console.log(
    'PASS htmlReader: isolation, interactivity, outline, highlight+memo, side notes, search, persistence',
  )
} finally {
  await app?.quit()
}
