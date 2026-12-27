import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Resvg } from '@resvg/resvg-js'
import { PDFDocument, PDFDict, PDFString, PDFHexString } from 'pdf-lib'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'export-labels-'))
const profile = path.join(dir, 'profile')
const privateFolder = '仅供样稿验证'
const privateName = '内部文件名'
fs.mkdirSync(profile)
fs.mkdirSync(path.join(dir, privateFolder))
const rel = privateFolder + '/' + privateName + '.png'
const missing = privateFolder + '/已移走.png'
const png = new Resvg(fs.readFileSync('tests/sample.svg'), { fitTo: { mode: 'width', value: 180 } })
  .render()
  .asPng()
fs.writeFileSync(path.join(dir, rel), png)
fs.writeFileSync(path.join(dir, privateFolder, '小图.png'), png)
const file = path.join(dir, '步行.md')
const src = [
  '# 公园记录',
  '![[' + rel + '|128]]',
  '![[' + rel + '|公开图例|144]]',
  '![公开说明|160](<' + rel + '>)',
  '## ![[' + privateFolder + '/小图.png|112]] 路线图',
  '![[' + rel + '|2025|128]]',
].join('\n\n')
fs.writeFileSync(file, src)
const mark = (src, id) => ({
  id,
  kind: 'highlight',
  color: '#ffe79a',
  at: 0,
  memo: '记录' + id,
  tags: [],
  quote: '图片 · ' + src,
  imagesOnly: true,
  pictures: [{ src, alt: src, before: '', after: '' }],
})
const marks = [
  mark(rel, 'a'),
  mark(missing, 'b'),
  {
    ...mark(rel, 'c'),
    quote: '图片 · 2 张',
    pictures: [rel + '|公开图例', rel + '|2025'].map((alt) => ({ src: rel, alt, before: '', after: '' })),
  },
]
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    records: { a: { id: 'a', name: path.basename(file), path: file, notes: marks, tags: [], assets: [] } },
  }),
)
const { page, errors, quit } = await launch([file], path.basename(dir) + '/profile')
try {
  await page.waitForSelector('.paper.read img')
  const before = await page.locator('.paper .photo img').evaluateAll((imgs) => imgs.map((el) => el.alt))
  assert.equal(await page.locator('.photo[data-note]').count(), 3)
  assert.equal(before[0], rel)
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op === 'exportDestination') {
        chrome.webview.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, result: { path: window.output, hash: '' } } }),
        )
        return
      }
      if (m.op === 'renderPdf' || (m.op === 'export' && m.format === 'pdf' && !m.encoded))
        window.pdfInput = m.content
      send(m)
    }
  })
  const failures = []
  for (const format of ['html', 'word', 'pdf', 'htmlWithNotes', 'wordWithNotes', 'pdfWithNotes']) {
    const withNotes = format.endsWith('WithNotes')
    const kind = format.replace('WithNotes', '')
    const output = path.join(dir, format + '.' + (kind === 'word' ? 'docx' : kind))
    await page.evaluate((file) => {
      window.output = file
      window.pdfInput = null
    }, output)
    await page.keyboard.press('Control+p')
    const dialog = page.locator('.exportChoices')
    await dialog.waitFor()
    if (withNotes) await dialog.locator('input[type=checkbox]').check()
    await dialog.locator('[data-format="' + kind + '"]').click()
    await page.waitForFunction(
      () =>
        !document.querySelector('.exportChoices') || document.querySelector('.exportChoices [role=alert]'),
      null,
      { timeout: 20000 },
    )
    if (await dialog.count()) throw Error(await dialog.innerText())
    assert(fs.statSync(output).size > 800)
    const data =
      kind === 'pdf'
        ? await page.evaluate(() => window.pdfInput)
        : kind === 'word'
          ? execFileSync('tar.exe', ['-xOf', output, 'word/document.xml'], {
              windowsHide: true,
              encoding: 'utf8',
            })
          : fs.readFileSync(output, 'utf8')
    let text = data
    if (kind === 'pdf') {
      const doc = await PDFDocument.load(fs.readFileSync(output))
      assert(doc.getPageCount() >= 1)
      for (const [, item] of doc.context.enumerateIndirectObjects())
        if (item instanceof PDFDict) {
          for (const [, value] of item.entries())
            if (value instanceof PDFString || value instanceof PDFHexString) text += value.decodeText()
        }
    }
    if (withNotes && kind === 'word')
      text += execFileSync('tar.exe', ['-xOf', output, 'word/comments.xml'], {
        windowsHide: true,
        encoding: 'utf8',
      })
    if (withNotes) assert(text.includes('记录a') && text.includes('记录b'), format + ' missing memo')
    else assert(!text.includes('记录a'))
    if (kind === 'html') {
      if (withNotes) assert(data.includes('图片 · 2 张'), 'keep image count in multi-image note')
      assert(data.includes('alt="2025"'), 'numeric caption with separate width')
    }
    const leaked = [privateFolder, privateName, dir, '小图.png'].filter((k) => text.includes(k)).length
    console.log(
      format,
      'hidden labels',
      leaked,
      'caption retained',
      data.includes('公开图例'),
      data.includes('公开说明'),
    )
    if (leaked || !data.includes('公开图例') || !data.includes('公开说明')) failures.push(format)
  }
  assert.deepEqual(failures, [], 'hidden wiki path or file name escaped into sharing output')
  assert.equal(await page.locator('.photo[data-note]').count(), 3)
  assert.deepEqual(
    await page.locator('.paper .photo img').evaluateAll((imgs) => imgs.map((el) => el.alt)),
    before,
  )
  assert.equal(fs.readFileSync(file, 'utf8'), src)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
