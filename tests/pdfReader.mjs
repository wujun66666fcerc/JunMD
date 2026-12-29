import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'pdf-reader-'))
const profile = path.join(path.basename(dir), 'data')
const pdfFile = path.join(dir, 'sample-report.pdf')

// Generate a real multi-page searchable PDF using pdf-lib.
const pdfDoc = await PDFDocument.create()
const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)
const texts = [
  ['JunMD PDF Reader Test Page One', 'Hello PDF annotation highlight workflow and cloud sync verification.'],
  ['JunMD PDF Reader Test Page Two', 'Second page target sentence for cross page search and jumping.'],
]
for (const [title, body] of texts) {
  const page = pdfDoc.addPage([595, 842])
  page.drawText(title, { x: 60, y: 760, size: 22, font: bold, color: rgb(0.08, 0.25, 0.23) })
  page.drawText(body, { x: 60, y: 700, size: 14, font, color: rgb(0.15, 0.18, 0.2) })
}
const pdfPages = pdfDoc.getPages()
pdfPages[0].node.set(
  PDFName.of('Annots'),
  pdfDoc.context.obj([
    {
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [60, 635, 150, 655],
      A: { S: 'URI', URI: PDFString.of('https://example.org/manual') },
    },
    { Type: 'Annot', Subtype: 'Link', Rect: [60, 605, 150, 625], Dest: [pdfPages[1].ref, 'Fit'] },
  ]),
)
fs.writeFileSync(pdfFile, await pdfDoc.save())

let app
try {
  app = await launch([pdfFile], profile)
  const { page, delay, shot, errors } = app
  await page.locator('.pdfPage .textLayer span').first().waitFor({ timeout: 15000 })
  await delay(500)

  // Read-only protections: no source button, no save dot.
  assert.equal(await page.locator('.sourceToggle').count(), 0, 'PDF must not show source toggle')
  assert.equal(await page.locator('.saveDot').count(), 0, 'PDF must never show unsaved dot')
  assert.equal(await page.locator('.pdfPageCount').innerText(), '/ 2')

  assert.equal(await page.locator('.docBadge').count(), 0)
  await page.locator('.pdfLink').first().click({ button: 'right' })
  await page.getByText('在系统浏览器打开', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.pdfLink').nth(1).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="当前页码"]').value === '2')
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await delay(300)

  // Keyboard shortcuts for edit/source must stay read-only.
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+/')
  await delay(200)
  assert.equal(await page.locator('.pdfRoot').count(), 1)
  assert.equal(await page.locator('textarea.writer').count(), 0)

  // Select text on page 1 and create a highlight with memo.
  const selectedOk = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.pdfPageSlot[data-page="1"] .textLayer span')]
    const target = spans.find((s) => s.textContent?.includes('Hello PDF annotation'))
    if (!target || !target.firstChild) return false
    const r = document.createRange()
    r.selectNodeContents(target.firstChild)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return true
  })
  assert.ok(selectedOk, 'should select PDF text layer span')
  await page.locator('.annotator .writeMemo').waitFor({ timeout: 5000 })
  await page.locator('.annotator .writeMemo').click()
  await page.locator('.bubble textarea').fill('PDF first page memo')
  await page.locator('.bubble .primary').click()
  await delay(600)

  // Verify mark rendered in textLayer and margin note bubble appears directly in default "适合阅读" mode.
  assert.equal(await page.locator('.pdfPage .textLayer mark[data-note]').count(), 1)
  assert.equal(await page.locator('.marginNotes .marginEntry').count(), 1)
  await delay(600)
  assert.ok(
    (await page.locator('.marginNotes').innerText()).includes('PDF first page memo'),
    'default PDF zoom should leave room for full memo preview bubble',
  )

  // Jump to page 2 and verify current page indicator.
  await page.getByLabel('当前页码').fill('2')
  await page.getByLabel('当前页码').press('Enter')
  await delay(500)
  assert.equal(await page.getByLabel('当前页码').inputValue(), '2')

  // In-PDF search for a word on page 2.
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找当前 PDF').fill('Second page')
  await delay(600)
  assert.equal(await page.locator('.find small[role="status"]').innerText(), '1 / 1')
  await page.keyboard.press('Escape')

  // Switch theme dark + themed PDF mode and screenshot.
  await page.getByRole('button', { name: '跟随阅读主题护眼' }).click()
  await delay(200)
  await shot('pdf-reader')

  // Export dialog shows PDF-specific options.
  await page.keyboard.press('Control+p')
  await page.locator('.exportChoices').waitFor()
  assert.equal(await page.locator('.exportChoices [data-format="pdf"]').count(), 1)
  assert.equal(await page.locator('.exportChoices [data-format="md"]').count(), 1)
  assert.equal(await page.locator('.exportChoices [data-format="word"]').count(), 0)
  await page.keyboard.press('Escape')

  // Verify workspace persistence and restart.
  await app.quit()
  app = await launch([], profile)
  await app.page.locator('.pdfPage .textLayer mark[data-note]').waitFor({ timeout: 15000 })
  await app.delay(400)
  const workspace = JSON.parse(fs.readFileSync(path.join(dir, 'data/workspace.json'), 'utf8'))
  const rec = Object.values(workspace.records).find((r) => r.name === 'sample-report.pdf')
  assert.ok(rec, 'PDF record persisted')
  assert.equal(rec.notes.length, 1)
  assert.equal(rec.notes[0].page, 1)
  assert.equal(rec.notes[0].memo, 'PDF first page memo')
  assert.equal(app.errors.length, 0, 'no page errors: ' + app.errors.join('; '))
  console.log(
    'PASS pdfReader: read-only, selection highlight, memo bubble, page jump, search, export options, persistence',
  )
} finally {
  await app?.quit()
}
