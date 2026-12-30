import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
const dir = fs.mkdtempSync(path.join(root, 'real-drop-'))
const home = path.join(dir, 'profile')
const first = path.join(dir, '开头.md')
const html = path.join(dir, '网页.html')
const pdf = path.join(dir, '试样.pdf')
const img = path.join(dir, '原图.png')
const second = path.join(dir, '临时', '开头.md')
const other = path.join(dir, '文档.md')
const third = path.join(dir, '分组.md')
const newImg = path.join(dir, '外部图片.png')
const file = path.join(home, 'workspace.json')
fs.mkdirSync(home)
fs.mkdirSync(path.dirname(second))
fs.copyFileSync('.build/app/ui/mark.png', img)
fs.copyFileSync(img, newImg)
fs.writeFileSync(first, '# 原有文档')
fs.writeFileSync(second, '# 同名文档\n\n![](../原图.png)')
fs.writeFileSync(other, '# 独立\n\n![](<' + img.replaceAll('\\', '/') + '>)')
fs.writeFileSync(third, '# 组内')
fs.writeFileSync(html, '<p>交互式网页</p><img src="原图.png">')
const pdfDoc = await PDFDocument.create()
pdfDoc.addPage().drawText('Report')
fs.writeFileSync(pdf, await pdfDoc.save())
const tree = [
  { id: 'junmd-home', name: 'Home', children: [] },
  { id: 'album', name: '收件', children: [] },
]
fs.writeFileSync(file, JSON.stringify({ version: 1, records: {}, tree, started: true, backupImports: true }))
const app = await launch([first], path.relative(root, home))
const { page, ctx, delay, shot } = app
const row = (name) => page.locator('.treeRow').filter({ hasText: name })
const record = (name) => row(name).first().getAttribute('title')
try {
  const client = await ctx.newCDPSession(page)
  // CDP supplies disk files to WebView2. Both the drag handlers and native
  // CoreWebView2File path extraction run without replacing the bridge.
  async function drop(paths, el) {
    const r = await el.boundingBox()
    const data = { items: [], files: paths, dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await client.send('Input.dispatchDragEvent', {
        type,
        x: Math.round(r.x + Math.min(100, r.width / 2)),
        y: Math.round(r.y + r.height / 2),
        data,
      })
      await delay(85)
    }
  }
  await page.locator('.read h1').waitFor()
  assert((await record('开头')).includes('\\UserData\\Home\\doc-'))
  await drop([third], page.locator('#album'))
  await row('分组').waitFor()
  assert((await record('分组')).includes('\\UserData\\收件\\doc-'))
  console.log('PASS startup argument, targeted library drop')
  await drop([second], page.locator('.read h1'))
  await page.locator('.read h1').getByText('同名文档').waitFor()
  assert.equal(await row('开头').count(), 2)
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  assert((await page.locator('.photo').getAttribute('data-path')).includes('\\UserData\\Home\\doc-'))
  await drop([other], page.locator('.read h1'))
  await page.locator('.read h1').getByText('独立').waitFor()
  await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
  assert((await page.locator('.photo').getAttribute('data-path')).includes('\\UserData\\Home\\doc-'))
  await drop([newImg], page.locator('.read h1'))
  await page.waitForFunction(() => document.querySelectorAll('.photo img').length === 2)
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert(fs.readFileSync(await record('文档'), 'utf8').includes('img/jun-'))
  assert(!fs.readFileSync(other, 'utf8').includes('img/jun-'))
  console.log('PASS same-name sources, parent/absolute pictures, image drop')
  await drop([pdf], page.locator('.live h1'))
  await page.locator('.pdfPage .textLayer span').first().waitFor()
  assert((await record('试样')).includes('\\UserData\\Home\\doc-'))
  await row('分组').click()
  await page.locator('.read h1').getByText('组内').waitFor()
  await drop([html], page.locator('.read h1'))
  await page.frameLocator('.htmlFrame').getByText('交互式网页').waitFor()
  const full = await record('网页')
  assert(full.includes('\\UserData\\Home\\doc-'))
  await row('网页').dragTo(page.locator('#album'))
  await delay(650)
  const moved = await record('网页')
  assert(moved.includes('\\UserData\\收件\\doc-'))
  assert(!fs.existsSync(full))
  await page.frameLocator('.htmlFrame').getByText('交互式网页').waitFor()
  assert(
    await page
      .frameLocator('.htmlFrame')
      .locator('img')
      .evaluate((el) => el.naturalWidth),
  )
  console.log('PASS drop PDF/HTML to Markdown body and move active HTML with resources')
  const blocked = path.join(dir, '受限.md')
  const link = path.join(dir, '关联目录')
  fs.symlinkSync(dir, link, 'junction')
  try {
    fs.writeFileSync(blocked, '# 受限\n\n![](关联目录/原图.png)')
    await row('分组').click()
    await page.locator('.read h1').getByText('组内').waitFor()
    const before = fs.readdirSync(path.join(home, 'UserData', 'Home'))
    await drop([blocked], page.locator('.read h1'))
    await page.getByText(/受限.md 未导入/).waitFor()
    assert.equal(await row('受限').count(), 0)
    assert.deepEqual(fs.readdirSync(path.join(home, 'UserData', 'Home')), before)
  } finally {
    fs.unlinkSync(link)
  }
  console.log('PASS failed attachment leaves no partial directory or fallback external record')
  await page.keyboard.press('Control+,')
  const toggle = page.getByRole('checkbox', { name: '导入文件自动备份' })
  await toggle.uncheck()
  await page.keyboard.press('Escape')
  const ext = path.join(dir, '本机.html')
  fs.copyFileSync(html, ext)
  await drop([ext], page.locator('.read h1'))
  const frame = () => page.frameLocator('.htmlFrame')
  await frame().getByText('交互式网页').waitFor()
  assert.equal(await record('本机'), ext)
  const oldURL = await page.locator('.htmlFrame').getAttribute('src')
  await row('本机').click({ button: 'right' })
  await page.locator('.menu').getByText('变更来源为应用内副本').click()
  await page.waitForFunction(
    (url) => document.querySelector('.htmlFrame')?.getAttribute('src') !== url,
    oldURL,
  )
  assert.notEqual(await record('本机'), ext)
  fs.unlinkSync(ext)
  fs.unlinkSync(img)
  await frame().getByText('交互式网页').waitFor()
  assert(
    await frame()
      .locator('img')
      .evaluate((el) => el.naturalWidth),
  )
  console.log('PASS disabling future copies, explicit migration of an active HTML viewer')
  assert.deepEqual(app.errors, [])
} catch (e) {
  await shot('verify-failed')
  console.log(await page.locator('.treeRow').allTextContents())
  throw e
} finally {
  await app.quit()
}
