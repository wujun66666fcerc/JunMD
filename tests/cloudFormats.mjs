import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { launch, root } from './driver.mjs'

process.env.JUNMD_TEST_EXE = path.resolve('.build/cloud-app/JunMD.exe')
const dir = fs.mkdtempSync(path.join(root, 'cloud-formats-'))
const pdfFile = path.join(dir, 'paper.pdf')
const htmlFile = path.join(dir, 'guide.html')

const doc = await PDFDocument.create()
const font = await doc.embedFont(StandardFonts.Helvetica)
const pg = doc.addPage([595, 842])
pg.drawText('Cloud Sync PDF Annotation Verification', { x: 60, y: 740, size: 16, font })
fs.writeFileSync(pdfFile, await doc.save())
fs.writeFileSync(
  htmlFile,
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>云端 HTML</title></head><body><h1>云端同步 HTML</h1><p id="t">跨设备同步批注正文。</p></body></html>',
)

const account = 'formats@example.org'
const password = randomUUID()
const folder = '格式同步测试'
const auth = 'Basic ' + Buffer.from(account + ':' + password).toString('base64')
const files = new Map()
const dirs = new Set(['/dav/'])
const digest = (b) => createHash('sha256').update(b).digest('hex').toUpperCase()

const server = createServer(async (req, res) => {
  const url = decodeURIComponent(req.url)
  const op = req.method
  const reply = (code, body = '') => {
    res.writeHead(code)
    res.end(body)
  }
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = Buffer.concat(chunks)
  if (req.headers.authorization !== auth) return reply(401)
  if (op === 'PROPFIND') {
    if (!dirs.has(url)) return reply(404)
    const list =
      req.headers.depth === '1'
        ? [...files].filter(([k]) => k.startsWith(url) && !k.slice(url.length).includes('/'))
        : []
    const row = (key, data) =>
      '<d:response><d:href>' +
      encodeURI(key) +
      '</d:href><d:propstat><d:prop><d:resourcetype>' +
      (data ? '' : '<d:collection/>') +
      '</d:resourcetype><d:getetag>' +
      (data ? '"' + digest(data) + '"' : '0') +
      '</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
    return reply(
      207,
      '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' + row(url) + list.map((x) => row(...x)).join('') + '</d:multistatus>',
    )
  }
  if (op === 'MKCOL') {
    dirs.add(url + '/')
    return reply(201)
  }
  if (op === 'PUT') {
    files.set(url, body)
    res.setHeader('ETag', '"' + digest(body) + '"')
    return reply(201)
  }
  if (op === 'GET') {
    const data = files.get(url)
    return data ? reply(200, data) : reply(404)
  }
  if (op === 'DELETE') return reply(files.delete(url) ? 204 : 404)
  reply(405)
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
process.env.JUNMD_DAV_TEST_PORT = String(server.address().port)

const device = (n) => path.relative(root, path.join(dir, n))
async function connect(app) {
  const welcomeBtn = app.page.getByRole('button', { name: '连接坚果云' })
  if (await welcomeBtn.count()) {
    await welcomeBtn.click()
  } else {
    await app.page.getByRole('button', { name: '设置中心' }).click()
    await app.page.getByRole('tab', { name: '云端同步' }).click()
  }
  await app.page.getByLabel('坚果云账号').fill(account)
  await app.page.getByLabel('应用密码').fill(password)
  await app.page.getByLabel('云端目录').fill(folder)
  await app.page.getByRole('button', { name: '连接并同步' }).click()
  await app.page.getByRole('button', { name: '断开连接' }).waitFor({ timeout: 15000 })
}

let a, b
try {
  // Device A opens PDF + HTML, annotates PDF, joins both to cloud sync.
  a = await launch([pdfFile, htmlFile], device('A'))
  await a.page.locator('.htmlFrame').waitFor({ timeout: 15000 })
  await a.delay(500)
  await a.page.locator('.treeRow', { hasText: 'paper.pdf' }).click()
  await a.page.locator('.pdfPage .textLayer span').first().waitFor({ timeout: 15000 })
  await a.page.evaluate(() => {
    const span = document.querySelector('.pdfPage .textLayer span')
    const r = document.createRange()
    r.selectNodeContents(span.firstChild)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(r)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await a.page.locator('.annotator .writeMemo').waitFor({ timeout: 5000 })
  await a.page.locator('.annotator .writeMemo').click()
  await a.page.locator('.bubble textarea').fill('A机同步到B机的PDF批注')
  await a.page.locator('.bubble .primary').click()
  await a.delay(400)

  await connect(a)
  await a.page.getByRole('button', { name: '选择文档' }).click()
  await a.page.locator('.library .pickAll', { hasText: '全选' }).click()
  await a.page.locator('.library .pickSync').click()
  await a.page.getByRole('dialog').getByRole('button', { name: '加入同步' }).click()
  await a.delay(2500)
  assert.ok([...files.keys()].some((k) => k.endsWith('.pdf')), 'PDF binary uploaded to WebDAV')
  assert.ok([...files.keys()].some((k) => k.endsWith('.html')), 'HTML file uploaded to WebDAV')
  await a.quit()
  a = undefined

  // Device B connects to same cloud folder and receives PDF + HTML + PDF memo/page.
  b = await launch([], device('B'))
  await connect(b)
  await b.delay(2000)
  await b.page.keyboard.press('Escape')
  await b.page.locator('.treeRow', { hasText: 'paper.pdf' }).waitFor({ timeout: 15000 })
  await b.page.locator('.treeRow', { hasText: 'guide.html' }).waitFor({ timeout: 15000 })
  await b.page.locator('.treeRow', { hasText: 'paper.pdf' }).click()
  await b.page.locator('.pdfPage .textLayer mark[data-note]').waitFor({ timeout: 15000 })
  await b.delay(600)
  const memoOk = await b.page.evaluate(() =>
    document.querySelector('.marginNotes .marginEntry')?.textContent?.includes('A机同步到B机的PDF批注'),
  )
  assert.ok(memoOk, 'synced PDF memo bubble must carry exact memo text')
  assert.ok(
    (await b.page.locator('.treeRow', { hasText: 'guide.html' }).count()) === 1,
    'HTML document synced alongside PDF',
  )
  console.log('PASS cloudFormats: PDF & HTML binary sync and PDF page-anchored memo sync')
} finally {
  await a?.quit()
  await b?.quit()
  server.close()
}
