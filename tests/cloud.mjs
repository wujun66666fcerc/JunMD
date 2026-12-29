import { launch, rewriteSample, root } from './driver.mjs'
import { readCheckpoint } from './fileLock.mjs'
import { cloudReading } from './cloudReading.mjs'
import { cloudActions } from './cloudActions.mjs'
import { cloudLibrary } from './cloudLibrary.mjs'
import { cloudEdges } from './cloudEdges.mjs'
import { cloudImages } from './cloudImages.mjs'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID, createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// Build with node build.mjs --cloud-test. The production executable has no
// transport override, even if the environment or profile came from QA.
process.env.JUNMD_TEST_EXE = path.resolve('.build/cloud-app/JunMD.exe')
const dir = fs.mkdtempSync(path.join(root, 'cloud-'))
const device = (n) => path.relative(root, path.join(dir, n))
const file = path.join(dir, '测试稿.md')
const photo = 'jun-' + 'f'.repeat(32) + '.png'
const img = path.join(dir, 'img', photo)
const raw = '\ufeff第一行\r\n第二行\n\n![图](img/' + photo + ')\r\n'
const account = 'sync@example.org',
  password = randomUUID(),
  folder = '同步测试'
const auth = 'Basic ' + Buffer.from(account + ':' + password).toString('base64')
const files = new Map(),
  dirs = new Set(['/dav/'])
const base = '/dav/' + folder + '/'
const digest = (b) => createHash('sha256').update(b).digest('hex').toUpperCase()
const hits = []
let deletionError = false
let limitPuts = Infinity
let outage = false,
  redirect = false,
  corrupt = false,
  failPublish = false
let statusCode = 0,
  mode = '',
  blockDownload,
  releaseDownload
let pausePair = false,
  onBody,
  unblock
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(req.url),
    op = req.method
  const reply = (code, body = '') => {
    res.writeHead(code)
    res.end(body)
  }
  const chunks = []
  for await (const data of req) chunks.push(data)
  const body = Buffer.concat(chunks)
  hits.push([op, url])
  if (redirect) {
    res.setHeader('Location', '/wrong')
    return reply(302)
  }
  if (req.headers.authorization !== auth) return reply(401)
  if (outage) return reply(503)
  if (statusCode) return reply(statusCode)
  if (op === 'PROPFIND' && mode === 'xml') return reply(207, '<multistatus>')
  if (op === 'PROPFIND' && mode === 'empty') return reply(207, '<d:multistatus xmlns:d="DAV:"/>')
  if (op === 'PROPFIND' && mode === 'truncated')
    return reply(
      207,
      '<d:multistatus xmlns:d="DAV:">' +
        '<d:response><d:collection/></d:response>'.repeat(750) +
        '</d:multistatus>',
    )
  if (op === 'GET' && url.endsWith('.md') && blockDownload) {
    blockDownload()
    blockDownload = undefined
    await new Promise((ok) => {
      releaseDownload = ok
    })
  }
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
    if (pausePair && req.headers.depth === '1') {
      if (unblock) {
        pausePair = false
        unblock()
      } else
        await Promise.race([
          new Promise((ok) => {
            unblock = ok
          }),
          delay(3500),
        ])
    }
    return reply(
      207,
      '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
        row(url) +
        list.map((x) => row(...x)).join('') +
        '</d:multistatus>',
    )
  }
  if (op === 'DELETE') return reply(deletionError ? 503 : files.delete(url) ? 204 : 404)
  if (op === 'MKCOL') {
    dirs.add(url + '/')
    return reply(201)
  }
  if (op === 'PUT') {
    if (url.endsWith('.md') && --limitPuts === 0) return reply(429)
    if (!dirs.has(url.slice(0, url.lastIndexOf('/') + 1))) return reply(409)
    if (failPublish && url.endsWith('.json')) return reply(503)
    files.set(url, body)
    res.setHeader('ETag', '"' + digest(body) + '"')
    return reply(201)
  }
  if (op === 'GET' && url.endsWith('.md') && onBody) {
    const write = onBody
    onBody = undefined
    await write()
  }
  if (op === 'GET' && files.has(url))
    return reply(200, corrupt && url.endsWith('.md') ? 'corrupt' : files.get(url))
  reply(404)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
process.env.JUNMD_DAV_TEST_PORT = String(server.address().port)
fs.mkdirSync(path.dirname(img))
fs.copyFileSync('.build/cloud-app/ui/mark.png', img)
fs.writeFileSync(file, raw)
fs.mkdirSync(path.join(dir, 'a'))
const state = (n) => path.join(dir, n, 'workspace.json')
const read = (n) => JSON.parse(readCheckpoint(state(n)))
fs.writeFileSync(
  state('a'),
  JSON.stringify({
    version: 1,
    records: {
      source: {
        path: file,
        name: path.basename(file),
        id: 'source',
        assets: [{ path: img, hash: digest(fs.readFileSync(img)) }],
        notes: [],
        tags: ['本机秘密标签'],
      },
      other: {
        path: path.join(dir, '无关原件.md'),
        name: '无关原件.md',
        id: 'other',
        assets: [],
        notes: [],
        tags: [],
      },
    },
  }),
)
const button = (p, name) => p.getByRole('button', { name, exact: true }).last()
const open = async (p) => {
  await button(p, '设置中心').click()
  const tab = p.getByRole('tab', { name: '云端同步' })
  await tab.waitFor()
  assert.equal(await tab.count(), 1)
  await tab.click()
}
const close = (p) => p.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
const status = (p) => p.locator('.cloudPanel [role=status]')
async function wait(p, match = /^已同步/) {
  try {
    await status(p).filter({ hasText: match }).waitFor({ timeout: 7000 })
  } catch (e) {
    throw Error(
      String(e) + '\n' + (await p.locator('.cloudPanel').innerText()) + ' ' + JSON.stringify(hits.slice(-5)),
    )
  }
}
const sync = async (p, expected) => {
  const start = hits.length
  await button(p, '立即同步').click()
  for (let i = 0; i < 60 && hits.length === start; i++) await delay(50)
  assert(hits.length > start)
  await wait(p, expected)
}
const fill = async (p, secret = password) => {
  await p.getByLabel('坚果云账号', { exact: true }).fill(account)
  await p.getByLabel('应用密码', { exact: true }).fill(secret)
  await p.getByLabel('云端目录', { exact: true }).fill(folder)
  // Explicitly exercise the document-only privacy setting on these profiles.
  await p.getByLabel('同步笔记和标签', { exact: true }).uncheck({ timeout: 3000 })
  await p.getByLabel('跨设备续读', { exact: true }).uncheck({ timeout: 3000 })
}
const confirm = (p, name) =>
  p
    .getByRole('dialog', { name: /加入坚果云同步|移到云端回收站|断开坚果云/ })
    .getByRole('button', { name, exact: true })
    .click()
const menu = async (p, label) => {
  await p.locator('.treeRow.leaf').filter({ hasText: '测试稿.md' }).first().click({ button: 'right' })
  await p.locator('.menu').getByText(label, { exact: true }).click()
}
const apps = []
const start = async (n, paths = []) => {
  const app = await launch(paths, device(n))
  apps.push(app)
  return app
}
try {
  const a = await start('a', [file]),
    p = a.page
  await p.setViewportSize({ width: 1040, height: 740 })
  await open(p)
  await a.shot('cloud-setup')
  await p.setViewportSize({ width: 380, height: 440 })
  assert(await p.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await p.setViewportSize({ width: 1040, height: 740 })
  await assert.rejects(a.rpc('cloudTest', { account, password, folder: '..' }), /名称/)
  await fill(p, 'wrong')
  await button(p, '测试连接').click()
  await wait(p, /401/)
  await fill(p)
  redirect = true
  await button(p, '测试连接').click()
  await wait(p, /重定向/)
  assert(!hits.some(([, url]) => url.includes('wrong')))
  redirect = false
  await button(p, '测试连接').click()
  await wait(p, /账号验证成功/)
  assert.equal(dirs.size, 1)
  await button(p, '连接并同步').click()
  await wait(p)
  assert.equal(files.size, 0)
  await close(p)
  await menu(p, '加入坚果云同步…')
  const begin = Date.now()
  await confirm(p, '加入同步')
  await open(p)
  await wait(p)
  console.log('first sync ms', Date.now() - begin)
  assert.equal(files.size, 3)
  assert.equal(files.get(base + 'objects/' + digest(raw) + '.md').toString(), raw)
  const index = [...files].find(([k]) => k.endsWith('.json'))[1].toString()
  for (const privateText of [password, account, dir, '本机秘密标签', '无关原件'])
    assert(!index.includes(privateText))
  for (const data of [
    readCheckpoint(state('a')),
    fs.readFileSync(path.join(dir, 'a', 'test-nutstore.bin')),
  ]) {
    assert(!data.includes(password) && !data.includes(account))
  }
  const before = hits.length
  await sync(p)
  assert(!hits.slice(before).some(([op]) => op === 'PUT'))
  await a.shot('cloud-online')
  const b = await start('b'),
    q = b.page
  await button(q, '连接坚果云').click()
  await fill(q)
  await button(q, '连接并同步').click()
  await wait(q)
  const item = () => Object.values(read('b').records).find((x) => x.cloud)
  const copy = item().path
  assert.equal(fs.readFileSync(copy, 'utf8'), raw)
  const modified = (f) => Number(fs.statSync(f, { bigint: true }).mtimeNs / 1000000n)
  assert.equal(JSON.parse(index).docs[0].modified, modified(file))
  assert.equal(modified(copy), modified(file), 'server upload and download times must never date the file')
  assert.deepEqual(fs.readFileSync(item().assets[0].path), fs.readFileSync(img))
  await close(q)
  await q.locator('.treeRow.leaf').filter({ hasText: '测试稿.md' }).click()
  await button(q, '源码').click()
  const writer = q.locator('textarea.writer')
  // Advance the app's four-second delay without slowing the whole suite.
  await q.evaluate(() => {
    const original = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 4000) {
        window.cloudDelay = ms
        return original(fn, 1100, ...args)
      }
      return original(fn, ms, ...args)
    }
  })
  await writer.focus()
  await q.keyboard.press('Control+Home')
  await q.keyboard.insertText('来自乙')
  await q.keyboard.press('Control+s')
  await q.locator('.filename[data-save-state="saved"]').waitFor()
  const updated = raw.replace('第一行', '来自乙第一行')
  assert.equal(fs.readFileSync(copy, 'utf8'), updated)
  const autoStart = Date.now()
  while (!files.has(base + 'objects/' + digest(updated) + '.md') && Date.now() - autoStart < 15000)
    await delay(100)
  assert(files.has(base + 'objects/' + digest(updated) + '.md'), 'auto-upload after save')
  assert.equal(await q.evaluate(() => window.cloudDelay), 4000)
  console.log('PASS automatic upload after four-second delay (accelerated)')
  await open(q)
  await wait(q)
  corrupt = true
  await sync(p, /校验失败/)
  assert.equal(fs.readFileSync(file, 'utf8'), raw)
  corrupt = false
  await sync(p)
  assert.equal(fs.readFileSync(file, 'utf8'), updated)
  await p.locator('.paper.read').filter({ hasText: '来自乙' }).waitFor()
  outage = true
  await rewriteSample(file, '甲的离线稿')
  await sync(p, /503/)
  assert.equal(fs.readFileSync(file, 'utf8'), '甲的离线稿')
  outage = false
  await rewriteSample(copy, '乙的离线稿')
  await sync(q)
  await sync(p)
  assert.equal(fs.readFileSync(file, 'utf8'), '乙的离线稿')
  assert.equal(modified(file), modified(copy))
  const stable = hits.length
  await sync(p)
  await sync(q)
  assert(!hits.slice(stable).some(([op, k]) => op === 'PUT' || k.includes('objects/')))
  const now = Date.now()
  await rewriteSample(file, '同刻的甲', now)
  await rewriteSample(copy, '同刻的乙', now)
  await sync(q)
  await sync(p, /冲突/)
  await a.shot('cloud-conflict')
  assert.equal(fs.readFileSync(file, 'utf8'), '同刻的甲')
  await button(p, '保留两份').click()
  await wait(p)
  const savedCopy = Object.values(read('a').records).find((x) => x.name.includes('冲突副本'))
  assert.equal(fs.readFileSync(savedCopy.path, 'utf8'), '同刻的乙')
  await sync(q, /等待授权/)
  await button(q, '允许自动写回').click()
  await wait(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '同刻的甲')
  await q.locator('.cloudListToggle').click()
  await q.getByLabel('自动写回', { exact: true }).uncheck()
  await rewriteSample(file, '同时写入的甲', now + 100)
  await rewriteSample(copy, '同时写入的乙', now + 101)
  pausePair = true
  await Promise.all([sync(p), sync(q)])
  assert(!pausePair)
  await sync(p)
  await sync(q)
  assert.equal(fs.readFileSync(file, 'utf8'), '同时写入的乙')
  assert.equal(fs.readFileSync(copy, 'utf8'), '同时写入的乙')
  assert.equal(modified(file), modified(copy))
  console.log('PASS offline edits, identical timestamps keep both, 1ms race converges, no ping-pong')
  await rewriteSample(file, '授权后才下载')
  await sync(p)
  await sync(q, /等待授权/)
  await sync(q, /等待授权/)
  assert.equal(fs.readFileSync(copy, 'utf8'), '同时写入的乙')
  assert.equal(await q.getByRole('dialog', { name: /同名/ }).count(), 0)
  await b.shot('cloud-allow')
  await button(q, '允许自动写回').click()
  await wait(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '授权后才下载')
  assert.equal(item().cloud.writeBack, true)
  await q.getByLabel('自动写回', { exact: true }).uncheck()
  await rewriteSample(file, '再授权')
  await sync(p)
  await sync(q, /等待授权/)
  assert.equal(fs.readFileSync(copy, 'utf8'), '授权后才下载')
  await q.getByLabel('自动写回', { exact: true }).check()
  await wait(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '再授权')
  console.log('PASS per-file grant, revoke and re-enable')
  const last = modified(copy)
  await rewriteSample(copy, '很旧的本地', last - 10000)
  const beforeOlder = hits.length
  await sync(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '再授权')
  assert(!hits.slice(beforeOlder).some(([op]) => op === 'PUT'))
  await rewriteSample(copy, '异常时钟', Date.now() + 86400000)
  await sync(q, /校准设备/)
  assert.equal(fs.readFileSync(copy, 'utf8'), '异常时钟')
  await rewriteSample(copy, '再授权', last)
  console.log('PASS old edits never overwrite newer remote, future clock paused')
  await rewriteSample(file, '等待下载的改稿')
  await sync(p)
  onBody = () => rewriteSample(copy, '下载时刚保存的稿件')
  await sync(q, /外部版本已更改/)
  assert.equal(fs.readFileSync(copy, 'utf8'), '下载时刚保存的稿件')
  await sync(q)
  await sync(p)
  assert.equal(fs.readFileSync(file, 'utf8'), '下载时刚保存的稿件')
  // Simulate a keystroke after the network read starts but before the response arrives.
  const old = fs.readFileSync(copy, 'utf8')
  assert.equal(
    await writer.inputValue(),
    old,
    'synced editor must have the current file before the next keystroke',
  )
  await rewriteSample(file, '慢速网络上的改稿')
  await sync(p)
  const waiting = new Promise((ok) => {
    blockDownload = ok
  })
  await button(q, '立即同步').click()
  await Promise.race([waiting, delay(4500)])
  assert(releaseDownload)
  await close(q)
  await writer.focus()
  await q.keyboard.press('Control+End')
  await q.keyboard.insertText('·本机又输入')
  releaseDownload()
  await delay(550)
  assert.equal(fs.readFileSync(copy, 'utf8'), old, 'incoming version must wait while the editor is dirty')
  await q.keyboard.press('Control+s')
  await q.locator('.filename[data-save-state="saved"]').waitFor()
  assert.equal(fs.readFileSync(copy, 'utf8'), old + '·本机又输入')
  await open(q)
  await sync(q)
  await sync(p)
  assert.equal(fs.readFileSync(file, 'utf8'), old + '·本机又输入')
  failPublish = true
  await rewriteSample(file, '中断后重试')
  await sync(p, /503/)
  failPublish = false
  await a.quit()
  const c = await start('a', [file]),
    r = c.page
  await open(r)
  await wait(r)
  await sync(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '中断后重试')
  await close(r)
  await menu(r, '移到云端回收站…')
  await confirm(r, '移到回收站')
  await open(r)
  await wait(r)
  await sync(q)
  assert.equal(fs.readFileSync(copy, 'utf8'), '中断后重试')
  assert.equal(item(), undefined, 'cloud trash must be checkpointed before status changes to synced')
  await q.locator('.cloudPanel summary').click()
  await button(q, '恢复到本机').click()
  await wait(q)
  assert.equal(item().path, copy, 'matching original should be reattached without downloading a duplicate')
  assert.equal(fs.readFileSync(item().path, 'utf8'), '中断后重试')
  const indexPath = [...files.keys()].find((k) => k.endsWith('.json'))
  const original = files.get(indexPath)
  files.delete(indexPath)
  await sync(q, /清单缺失|缺少已同步/)
  files.set(indexPath, original)
  await sync(q)
  for (const code of [403, 429, 507]) {
    statusCode = code
    await sync(q, new RegExp(String(code)))
    assert.equal(fs.readFileSync(item().path, 'utf8'), '中断后重试')
  }
  statusCode = 0
  for (const [kind, error] of [
    ['xml', /目录格式/],
    ['empty', /不完整/],
    ['truncated', /条目过多/],
  ]) {
    mode = kind
    await sync(q, error)
  }
  mode = ''
  await sync(q)
  await button(q, '断开连接').click()
  await confirm(q, '断开连接')
  await button(q, '测试连接').waitFor()
  assert(!fs.existsSync(path.join(dir, 'b', 'test-nutstore.bin')))
  await cloudReading({ dir, start, files, base, button, fill, wait, open, close, hits, read, state })
  await cloudEdges({
    dir,
    start,
    files,
    base,
    digest,
    button,
    fill,
    wait,
    open,
    hits,
    cap: (n) => {
      limitPuts = n
    },
  })
  assert(!hits.some(([op]) => op === 'DELETE'))
  await cloudLibrary({
    dir,
    start,
    files,
    base,
    digest,
    button,
    fill,
    wait,
    open,
    close,
    hits,
    read,
    state,
    sync,
    offline: (value) => {
      outage = value
    },
    failDelete: (value) => {
      deletionError = value
    },
  })
  await cloudActions({
    dir,
    start,
    files,
    button,
    fill,
    wait,
    open,
    close,
    hits,
    read,
    state,
    sync,
    pair: () => {
      unblock = undefined
      pausePair = true
    },
    paired: () => !pausePair,
  })
  await cloudImages({ dir, start, files, digest, button, fill, wait, open, close, hits, read, sync })
  for (const app of apps) assert.deepEqual(app.errors, [])
  console.log('PASS Nutstore WebDAV · isolated Windows profiles,', hits.length, 'requests')
} finally {
  for (const app of apps) if (app.child.exitCode === null) await app.quit()
  server.closeAllConnections()
  server.close()
}
