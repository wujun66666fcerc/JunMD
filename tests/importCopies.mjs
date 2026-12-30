import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'copies-'))
const profile = path.join(path.basename(dir), 'data')
const home = path.join(root, profile)
const imports = path.join(home, 'UserData', 'Home')
const draft = path.join(dir, '旧文档.md')
const file = path.join(dir, '下载.md')
const picture = path.join(dir, '图 1.png')
const html = path.join(dir, '页面.htm')
const pdf = path.join(dir, '报告.pdf')
const source = '\uFEFF# 下载\r\n\n![插图](图%201.png)\r\n\n~~~\n![](跳过.png)\n~~~'
fs.writeFileSync(file, source)
fs.writeFileSync(draft, '旧稿\r\n\r\n![](图%201.png)')
fs.copyFileSync('.build/app/ui/mark.png', picture)
fs.copyFileSync(picture, path.join(dir, '跳过.png'))
fs.writeFileSync(
  html,
  '<link rel="stylesheet" href="page.css"><img src="图%201.png"><button>打开</button><script src="page.js"></script>',
)
fs.writeFileSync(
  path.join(dir, 'page.js'),
  'document.querySelector("button").onclick=e=>e.target.textContent="成功"',
)
fs.writeFileSync(path.join(dir, 'page.css'), 'button{color:rgb(12,34,56)}')
const doc = await PDFDocument.create()
doc.addPage().drawText('Report')
fs.writeFileSync(pdf, await doc.save())
let app = await launch([draft], profile)
const row = (name) => app.page.locator('.treeRow').filter({ hasText: name }).first()
const disk = (name) => row(name).getAttribute('title')
const send = (paths) =>
  app.page.evaluate(
    (data) => chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data } })),
    paths,
  )
const menu = () => app.page.locator('.menu')
const switchSource = '变更来源为应用内副本'
try {
  const { page, shot } = app
  await page.waitForSelector('.read .photo img')
  assert.equal(await disk('旧文档'), draft)
  await page.keyboard.press('Control+,')
  const toggle = page.getByRole('checkbox', { name: '导入文件自动备份' })
  await page.waitForSelector('.generalSettings')
  assert.equal(await toggle.count(), 1, '常规设置提供导入文件自动备份')
  assert.equal(await toggle.isChecked(), false)
  await toggle.check()
  await shot('import-settings')
  await page.keyboard.press('Escape')
  const start = performance.now()
  await send([pdf, html, file])
  await page.locator('.read h1').getByText('下载').waitFor()
  const copy = await disk('下载')
  console.log('三篇入库并显示正文', Math.round(performance.now() - start), 'ms')
  for (const f of [file, html, pdf]) {
    const target = await disk(path.basename(f))
    assert(target.startsWith(imports + path.sep), target)
    assert.deepEqual(fs.readFileSync(target), fs.readFileSync(f))
  }
  assert.equal(await disk('旧文档'), draft)
  assert.equal(fs.existsSync(path.join(path.dirname(copy), '跳过.png')), false)
  await page.keyboard.press('Control+/')
  await page.waitForSelector('.writer')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('改稿')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert.equal(fs.readFileSync(copy, 'utf8'), source + '改稿')
  assert.equal(fs.readFileSync(file, 'utf8'), source)
  await send([file, copy])
  await row('下载').click({ button: 'right' })
  assert.equal(await menu().getByText(switchSource).count(), 0)
  assert(await menu().getByText('已使用应用内副本').isDisabled())
  await page.keyboard.press('Escape')
  await row('旧文档').click()
  await page.waitForSelector('.read .photo img')
  await row('旧文档').click({ button: 'right' })
  await shot('import-menu')
  await menu().getByText(switchSource).click()
  await page.waitForFunction(() =>
    document.querySelector('.treeRow[aria-current=page]')?.title.includes('\\UserData\\'),
  )
  const oldCopy = await disk('旧文档')
  assert.deepEqual(fs.readFileSync(draft), fs.readFileSync(oldCopy))
  await page.waitForFunction(() => document.querySelector('.photo')?.dataset.path.includes('\\UserData\\'))
  assert.equal(fs.readdirSync(imports).length, 4)
  await app.delay(850)
  await app.quit()
  for (const f of [file, html, pdf, picture, draft, path.join(dir, 'page.js'), path.join(dir, 'page.css')])
    fs.unlinkSync(f)
  app = await launch([], profile)
  await app.page.waitForFunction(() => document.querySelector('.read .photo img')?.naturalWidth)
  await row('页面').click()
  const button = app.page.frameLocator('.htmlFrame').locator('button')
  await button.click()
  assert.equal(await button.innerText(), '成功')
  assert.equal(await button.evaluate((el) => getComputedStyle(el).color), 'rgb(12, 34, 56)')
  assert(
    await app.page
      .frameLocator('.htmlFrame')
      .locator('img')
      .evaluate((el) => el.naturalWidth),
  )
  await row('报告').click()
  await app.page.locator('.pdfPage .textLayer span').first().waitFor()
  await row('下载').click()
  await app.page.waitForFunction(() => document.querySelector('.read .photo img')?.naturalWidth)
  assert.equal(await disk('下载'), copy)
  assert.deepEqual(app.errors, [])
  console.log(
    'PASS import copies, retained external mapping, manual switch, deduplication, editing and offline resources',
  )
} finally {
  await app.quit()
}
