import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { readCheckpoint } from './fileLock.mjs'

// Large libraries and malformed pages are exercised on the loopback build only.
export async function cloudEdges({ dir, start, files, base, digest, button, fill, wait, open, hits, cap }) {
  files.clear()
  const home = path.join(dir, 'edges')
  const foreground = path.join(dir, '本机专用.md')
  fs.writeFileSync(foreground, '只在本机')
  const extra = path.join(dir, '多选加入.md')
  fs.writeFileSync(extra, '批量加入')
  const { page, rpc, shot } = await start('edges', [extra, foreground])
  await open(page)
  await fill(page)
  await button(page, '连接并同步').click()
  await wait(page)
  const { space } = await rpc('cloudStatus')
  await assert.rejects(rpc('cloudScan', { space: 'wrong' }), /目录已变化/)
  const folder = path.join(home, 'UserData', '坚果云', space)
  fs.mkdirSync(folder, { recursive: true })
  const collision = path.join(folder, '同名.md')
  fs.writeFileSync(collision, '不得覆盖')
  const limit = 32 * 1024 * 1024
  const big = path.join(dir, '大文件.md')
  const bytes = Buffer.alloc(limit, 97)
  fs.writeFileSync(big, bytes)
  const bigHash = digest(bytes)
  assert.equal((await rpc('cloudInspect', { space, path: big, assets: [] })).hash, bigHash)
  fs.appendFileSync(big, 'x')
  await assert.rejects(rpc('cloudInspect', { space, path: big, assets: [] }), /32 MB/)
  await assert.rejects(
    rpc('cloudPull', { space, path: '', name: 'CON.md', hash: bigHash, images: [] }),
    /名称/,
  )
  await assert.rejects(
    rpc('cloudPull', { space, path: '', name: '../越界.md', hash: bigHash, images: [] }),
    /名称/,
  )
  const junction = path.join(dir, 'junction')
  fs.symlinkSync(folder, junction, 'junction')
  await assert.rejects(
    rpc('cloudInspect', { space, path: path.join(junction, '同名.md'), assets: [] }),
    /链接或联接点/,
  )
  const writer = '8'.repeat(32),
    key = base + 'junmd-' + writer + '.json'
  const generated = new Map()
  const docs = Array.from({ length: 200 }, (_, i) => {
    const value =
      i === 0
        ? Buffer.from('\ufeff甲\r\n乙\n🚀', 'utf16le')
        : i === 1
          ? Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0d, 0x0a])
          : i === 2
            ? Buffer.alloc(0)
            : Buffer.from('测试文档 #' + i + '\r\n\r\n' + '文'.repeat(i === 3 ? 500000 : 32))
    const hash = digest(value)
    const id = (i + 1).toString(16).padStart(32, '0')
    generated.set(id, hash)
    files.set(base + 'objects/' + hash + '.md', value)
    return { id, name: i < 2 ? '同名.md' : '文件 ' + i + ' #🪷.md', hash, clock: { [writer]: 1 }, images: [] }
  })
  const publish = () =>
    files.set(
      key,
      Buffer.from(
        JSON.stringify({
          version: 1,
          writer,
          docs,
          folders: { [docs[1].id]: { tick: 1, path: ['资料库'] } },
        }),
      ),
    )
  const run = async () => {
    const start = Date.now()
    await button(page, '立即同步').click()
    await page.waitForFunction(
      () => document.querySelector('.cloudState [role=status]')?.textContent.startsWith('已同步'),
      null,
      { timeout: 60000 },
    )
    return Date.now() - start
  }
  publish()
  await page.evaluate(() => {
    let last = performance.now()
    window.jitter = []
    window.checkRefresh = setInterval(() => {
      const t = performance.now()
      window.jitter.push(t - last)
      last = t
    }, 16)
  })
  const initial = await run()
  const from = hits.length
  const second = await run()
  const intervals = await page.evaluate(() => {
    clearInterval(window.checkRefresh)
    return window.jitter
  })
  console.log('200 docs ms', {
    initial,
    second,
    longestUIInterval: Math.round(Math.max(...intervals)),
    requests: hits.length - from,
  })
  assert.deepEqual(
    hits.slice(from).map(([op]) => op),
    ['PROPFIND'],
  )
  const stored = JSON.parse(readCheckpoint(path.join(home, 'workspace.json')))
  const joined = Object.values(stored.records).filter((m) => m.cloud)
  assert.equal(joined.length, docs.length)
  assert.equal(joined.filter((m) => m.name === '同名.md').length, 2)
  assert.equal(new Set(joined.map((m) => m.path)).size, docs.length)
  for (const m of joined) assert.equal(digest(fs.readFileSync(m.path)), generated.get(m.cloud.id))
  assert.equal(fs.readFileSync(collision, 'utf8'), '不得覆盖')
  assert.equal(fs.readFileSync(foreground, 'utf8'), '只在本机')
  assert.equal(await page.locator('.treeRow .cloudMark').count(), docs.length)
  await page.setViewportSize({ width: 1024, height: 720 })
  await shot('cloud-batch')
  await page.setViewportSize({ width: 380, height: 440 })
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await page.setViewportSize({ width: 1024, height: 720 })
  files.set(key, Buffer.from('{"version":999}'))
  await button(page, '立即同步').click()
  await wait(page, /无法识别/)
  publish()
  await run()
  await button(page, '暂停自动同步').click()
  await wait(page, /暂停/)
  const pauseAt = hits.length
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  const row = (name) => page.locator('.treeRow.leaf').filter({ hasText: name })
  await row('本机专用.md').click()
  await row('多选加入.md').click({ modifiers: ['Control'] })
  await row('多选加入.md').click({ button: 'right' })
  await page.locator('.menu').getByText('加入坚果云同步…', { exact: true }).click()
  await page
    .getByRole('dialog', { name: /加入坚果云同步/ })
    .getByRole('button', { name: '加入同步', exact: true })
    .click()
  await page.waitForFunction(() => document.querySelectorAll('.treeRow .cloudMark').length === 202)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await open(page)
  await wait(page, /暂停/)
  assert.equal(hits.length, pauseAt)
  await button(page, '恢复自动同步').click()
  await wait(page)
  assert.equal(hits.slice(pauseAt).filter(([op]) => op === 'PUT').length, 3, 'two bodies, one index')
  await button(page, '立即同步').click()
  await wait(page)
  const moved = extra + '.moved'
  fs.renameSync(extra, moved)
  await button(page, '立即同步').click()
  await wait(page, /找不到本机原件/)
  assert(!fs.existsSync(extra))
  const list = page.locator('.cloudListToggle')
  if ((await list.getAttribute('aria-expanded')) !== 'true') await list.click()
  await page
    .locator('.cloudFile')
    .filter({ hasText: '找不到本机文件' })
    .getByRole('button', { name: '恢复到本机' })
    .click()
  await wait(page)
  const recovered = Object.values(JSON.parse(readCheckpoint(path.join(home, 'workspace.json'))).records).find(
    (m) => m.name === '多选加入.md' && m.cloud,
  )
  assert(recovered.path.startsWith(folder + path.sep))
  assert.equal(fs.readFileSync(recovered.path, 'utf8'), '批量加入')
  assert.equal(fs.readFileSync(moved, 'utf8'), '批量加入')
  const batch = joined.slice(0, 27)
  batch.forEach((m, i) => fs.writeFileSync(m.path, '第' + i + '篇更新'))
  cap(26)
  await button(page, '立即同步').click()
  await wait(page, /429/)
  const resumed = hits.length
  await run()
  const retried = hits.slice(resumed).filter(([op, url]) => op === 'PUT' && url.endsWith('.md')).length
  assert.equal(retried, 3, '24 completed changes should survive rate limiting')
  console.log('PASS rate-limit checkpoint: retried', retried, 'of 27')
  console.log('PASS missing original is recovered only on request without touching the moved file')
  console.log('PASS multi-select, paused offline queue, resume and single manifest publish')
  console.log(
    'PASS 32MB boundary, junction, unsafe paths, same-name restore, UTF16/GB18030, empty, large text, unknown version',
  )
}
