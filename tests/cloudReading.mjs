import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function cloudReading({
  dir,
  start,
  files,
  base,
  button,
  fill,
  wait,
  open,
  close,
  hits,
  read,
  state,
}) {
  files.clear()
  const name = '长文续读.md',
    source = path.join(dir, name)
  const paragraphs = Array.from({ length: 180 }, (_, i) => '第 ' + i + ' 段 ' + '随文阅读'.repeat(10))
  const rows = Array.from(
    { length: 160 },
    (_, i) => '> | 学习记录第 ' + (i + 1) + ' 行 · ' + '可见的内容'.repeat(5) + ' | 备注 |',
  )
  paragraphs.push(['> | 编号 | 说明 |', '> | --- | --- |', ...rows].join('\r\n'))
  fs.writeFileSync(source, paragraphs.join('\r\n\r\n'))
  fs.mkdirSync(path.join(dir, 'reader'))
  const note = {
    id: 'first',
    kind: 'pen',
    quote: '第 0 段',
    at: 0,
    before: '',
    after: ' ',
    color: '#ffcf46',
    memo: '第一条心得',
    tags: ['重要'],
  }
  const missing = {
    ...note,
    id: 'missing',
    quote: '第 9 段',
    before: '已删除',
    after: ' 后附',
    at: -1,
    memo: '待补原句',
    repeat: { copies: 2, index: 1, shared: 1 },
  }
  const initial = { id: 'original', path: source, name, tags: ['旅行'], notes: [note, missing], assets: [] }
  // Merely reviewing a recovered local draft must not replace its file
  // or prevent other documents' notes from being sent at shutdown.
  const local = path.join(dir, '单独的文件.md')
  const original = '单独的原件',
    draft = '只恢复到工作区'
  fs.writeFileSync(local, original)
  fs.writeFileSync(
    state('reader'),
    JSON.stringify({
      version: 1,
      records: { original: initial, local: { id: 'local', name: path.basename(local), path: local } },
      unsaved: {
        local: {
          text: draft,
          encoding: 'utf-8',
          eol: '\n',
          hash: createHash('sha256').update(original).digest('hex').toUpperCase(),
        },
      },
      prefs: { theme: 'warm', size: 20, line: 1.8, width: 700 },
    }),
  )
  const connect = async (p) => {
    await fill(p)
    for (const label of ['同步笔记和标签', '跨设备续读', '同步阅读偏好'])
      await p.getByLabel(label, { exact: true }).check()
    await button(p, '连接并同步').click()
    await wait(p)
  }
  const a = await start('reader', [source]),
    p = a.page
  await p.getByRole('button', { name: '恢复编辑' }).click()
  await p.locator('.paper.read p').filter({ hasText: draft }).waitFor()
  await p.keyboard.press('Alt+ArrowLeft')
  await p.locator('.paper.read p').filter({ hasText: '第 0 段' }).waitFor()
  assert.equal(fs.readFileSync(local, 'utf8'), original)
  await open(p)
  await connect(p)
  await button(p, '选择文档').click()
  await p.getByRole('checkbox', { name, exact: true }).click()
  await button(p, '加入同步').click()
  await p
    .getByRole('dialog', { name: /加入坚果云同步/ })
    .getByRole('button', { name: '加入同步', exact: true })
    .click()
  await open(p)
  await wait(p)
  await a.shot('cloud-reading')
  const index = () => [...files.keys()].find((k) => k.includes('junmd-notes-'))
  assert(files.get(index()).toString().includes('第一条心得'))
  assert(files.get(index()).toString().includes(missing.memo))
  assert(!files.get(index()).toString().includes(dir))
  const readKey = () => [...files.keys()].find((k) => k.startsWith(base + 'junmd-read-'))
  assert(readKey())
  await close(p)
  const scroll = async (page, y) => {
    await page
      .locator('.scroll.scroller')
      .first()
      .evaluate((el, y) => (el.scrollTop = y), y)
    await delay(250)
  }
  const quick = async (page) => {
    const n = hits.length
    await button(page, '立即同步坚果云').click()
    await page.waitForFunction(
      () => document.querySelector('[aria-label="立即同步坚果云"]')?.disabled === false,
    )
    assert(hits.length > n)
    return hits.slice(n)
  }
  const pos = (page) =>
    page
      .locator('.scroll.scroller')
      .first()
      .evaluate((el) => el.scrollTop)
  // In a quote, the same cell has a different row height on a narrow
  // screen. A pixel offset alone would land several pages away.
  const row = (page) => page.locator('.paper blockquote tr').nth(65)
  const y = await row(p).evaluate((el) => {
    const pane = el.closest('.scroll.scroller')
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('td'))
    const first = range.getClientRects()[0]
    pane.scrollTop += first.top + first.height / 2 - pane.getBoundingClientRect().top - 58
    return pane.scrollTop
  })
  await p.waitForFunction((y) => Math.abs(document.querySelector('.scroll.scroller').scrollTop - y) < 2, y)
  const sent = await quick(p)
  assert.deepEqual(
    sent.filter(([op]) => op === 'PUT'),
    [['PUT', readKey()]],
  )
  const point = JSON.parse(files.get(readKey()))
  assert.equal(point.blockLine?.tag, 'TABLE')
  assert.equal(point.spot.line, undefined)
  assert(Math.abs(point.spot.y - y) < 2)
  assert(!files.get(readKey()).toString().includes('学习记录'))
  const narrow = await start('narrow-reader'),
    n = narrow.page
  await n.setViewportSize({ width: 746, height: 620 })
  await button(n, '连接坚果云').click()
  await connect(n)
  await close(n)
  await row(n).waitFor()
  await n.waitForFunction(
    () => {
      const view = document.querySelector('.scroll.scroller').getBoundingClientRect()
      return document
        .elementFromPoint(view.left + view.width / 2, view.top + 58)
        ?.closest('tr')
        ?.textContent.includes('学习记录第 65 行')
    },
    undefined,
    { timeout: 5000 },
  )
  assert.deepEqual(await quick(n), [['PROPFIND', base]])
  await narrow.quit()
  await scroll(p, 0)
  console.log('PASS nested table anchor restored in a narrow reader without echo')
  const from = hits.length
  for (let i = 1; i <= 4; i++) await scroll(p, i * 900)
  assert.equal(hits.length, from, 'scroll should not touch network')
  const calls = await quick(p)
  assert.deepEqual(
    calls.filter(([op]) => op === 'PUT'),
    [['PUT', readKey()]],
  )
  const first = JSON.parse(files.get(readKey()))
  assert(Math.abs(first.spot.y - 3600) < 3)
  assert(files.get(readKey()).length < 1024)
  const b = await start('receiver'),
    q = b.page
  await button(q, '连接坚果云').click()
  await connect(q)
  const linked = () => Object.values(read('receiver').records).find((m) => m.cloud)
  const copy = linked()
  assert.deepEqual(copy.tags, ['旅行'])
  assert.deepEqual(copy.notes[0].tags, ['重要'])
  assert.equal(copy.notes[0].memo, '第一条心得')
  assert.equal(copy.notes[1].memo, missing.memo)
  assert.equal(copy.notes[1].at, -1)
  assert.deepEqual(copy.notes[1].repeat, missing.repeat)
  assert.equal(read('receiver').prefs.theme, 'warm')
  assert.equal(read('receiver').layout.pane.doc, copy.id)
  await close(q)
  await q.locator('.paper.read').waitFor()
  assert.equal(await q.locator('mark[data-note="missing"]').count(), 0)
  await delay(350)
  assert(Math.abs((await pos(q)) - 3600) < 8, 'reading anchor was not restored')
  assert.deepEqual(await quick(q), [['PROPFIND', base]], 'no echo of remote progress or notes')
  await scroll(q, 0)
  await q.locator('mark.pen').first().click()
  await q.locator('.bubble textarea').fill('来自另一台电脑的笔记')
  await q.keyboard.press('Escape')
  await q.locator('.bubble').waitFor({ state: 'hidden' })
  const annotationCalls = await quick(q)
  assert.equal(annotationCalls.filter(([op, k]) => op === 'PUT' && k.includes('junmd-notes-')).length, 1)
  assert(!annotationCalls.some(([, url]) => url.endsWith('.md')))
  await quick(p)
  assert.equal(read('reader').records.original.notes[0].memo, '来自另一台电脑的笔记')
  assert.equal(read('reader').records.original.notes[1].at, -1)
  assert(Math.abs((await pos(p)) - 3600) < 8, 'a refresh must not move the current reader')
  await scroll(p, 4800)
  await p
    .locator('.paper p')
    .nth(55)
    .evaluate((el) => {
      const selection = getSelection(),
        r = document.createRange()
      r.selectNodeContents(el)
      selection.removeAllRanges()
      selection.addRange(r)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await button(p, '写心得').click()
  await p.locator('.bubble textarea').fill('关窗前最后一笔')
  await p.locator('.bubble input').fill('新标签')
  const closed = Date.now()
  await p
    .evaluate(() =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'closing' } })),
    )
    .catch(() => {})
  for (let i = 0; i < 50 && a.child.exitCode === null; i++) await delay(100)
  assert.notEqual(a.child.exitCode, null)
  assert.equal(read('reader').unsaved.local.text, draft)
  assert.equal(fs.readFileSync(local, 'utf8'), original)
  assert(files.get(index()).toString().includes('关窗前最后一笔'))
  assert(files.get(index()).toString().includes('新标签'))
  assert(Math.abs(JSON.parse(files.get(readKey())).spot.y - 4800) < 3, 'close flush')
  console.log(
    'PASS read-only scroll, position bytes and exit ms',
    files.get(readKey()).length,
    Date.now() - closed,
  )
  await b.quit()
  const startAt = hits.length
  const c = await start('receiver'),
    r = c.page
  await r.waitForFunction(
    () => Math.abs(document.querySelector('.scroll.scroller')?.scrollTop - 4800) < 8,
    null,
    { timeout: 9000 },
  )
  await delay(400)
  const cold = hits.slice(startAt)
  assert.equal(cold.length, 3, 'only directory, changed notes and one new position should be fetched')
  assert(linked().notes.some((n) => n.memo === '关窗前最后一笔' && n.tags.includes('新标签')))
  assert.equal(cold.filter(([op]) => op === 'PROPFIND').length, 1)
  assert(
    !cold.some(([op, url]) => op === 'PUT' || url.endsWith('.md')),
    'cold start should reuse unchanged local cache',
  )
  await c.shot('cloud-resume')
  const status = await c.rpc('cloudStatus')
  const requests = hits.length
  for (const cap of ['maxUp', 'maxDown', 'maxRequests']) {
    await assert.rejects(c.rpc('cloudScan', { space: status.space, [cap]: 0 }), /流量保护/)
  }
  assert.equal(hits.length, requests, 'budget guard must stop before connecting')
  assert.deepEqual(await quick(r), [['PROPFIND', base]], 'manual override after automatic budget stop')
  const currentBudget = read('receiver').cloudTraffic[status.quota]
  assert(currentBudget.days.some((day) => day.down > 0))
  await r.evaluate(() => {
    for (let i = 0; i < 30; i++) window.dispatchEvent(new Event('focus'))
  })
  await delay(250)
  assert.equal(hits.length, requests + 1, 'focus events should not trigger sync')
  await c.quit()
  const explicit = path.join(dir, '指定打开.md')
  fs.writeFileSync(explicit, '用户选择的文档')
  const current = JSON.parse(files.get(readKey()))
  files.set(
    readKey(),
    Buffer.from(
      JSON.stringify({ ...current, time: Date.now(), spot: { ...current.spot, y: 0, offset: 0, dy: 0 } }),
    ),
  )
  const d = await start('receiver', [explicit])
  await open(d.page)
  await wait(d.page)
  assert.equal(read('receiver').records[read('receiver').layout.pane.doc].path, explicit)
  await button(d.page, '继续阅读').click()
  await d.page.locator('.cloudPanel').waitFor({ state: 'hidden' })
  await d.page.waitForFunction(() => document.querySelector('.paper.read')?.innerText.includes('第 0 段'))
  await open(d.page)
  await d.page.getByLabel('同步笔记和标签', { exact: true }).uncheck()
  files.set(index(), Buffer.from('bad data'))
  const at = hits.length
  await button(d.page, '立即同步').click()
  await wait(d.page)
  assert(!hits.slice(at).some(([, k]) => k.includes('notes-')))
  await d.quit()
  const oldProfile = read('receiver')
  delete oldProfile.cloudOptions
  fs.writeFileSync(state('receiver'), JSON.stringify(oldProfile))
  const old = hits.length
  const upgraded = await start('receiver')
  await open(upgraded.page)
  await wait(upgraded.page)
  assert.equal(await upgraded.page.getByLabel('同步笔记和标签', { exact: true }).isChecked(), false)
  assert.deepEqual(hits.slice(old), [['PROPFIND', base]], 'upgrades keep old private data local')
  await upgraded.quit()
  console.log(
    'PASS bidirectional notes, tags, reading preferences, cold resume, explicit launch, manual sync and disabled privacy',
  )
}
