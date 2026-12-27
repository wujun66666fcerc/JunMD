import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { launch, root } from './driver.mjs'
import { lockSample, readCheckpoint, waitForWorkspace } from './fileLock.mjs'
const count = Number(process.argv.find((s) => /^\d+$/.test(s)) ?? 1200)
const dir = fs.mkdtempSync(path.join(root, 'progress-'))
const profile = path.join(dir, 'workspace')
const state = path.join(profile, 'workspace.json')
fs.mkdirSync(profile)
const records = {}
const items = Array.from({ length: count }, (_, i) => {
  const doc = 'd' + i,
    name = '学习资料' + i + '.md'
  records[doc] = {
    id: doc,
    name,
    path: path.join(dir, name),
    notes: [],
    tags: i === count - 1 ? ['拐角 }{ " 📖'] : [],
    assets: [],
  }
  return { id: 'r' + i, doc, name: '', children: [] }
})
const tree = [{ id: 'junmd-home', name: 'Home', children: items }]
const typing = process.argv.includes('--typing')
const target = typing ? 'd' + Math.floor(count / 2) : 'd0'
const body = Array.from(
  { length: typing ? 12 : 500 },
  (_, i) => '第 ' + i + ' 段。阅读位置随当前分区保存。',
).join('\n\n')
const sample = typing ? body + '\n\n~~~js\nconst a = 1\n~~~' : body
const file = records[target].path
if (typing) {
  records[target].codeSize = { [sample.indexOf('~~~')]: { width: 540, leading: 1.3 } }
  records[target].notes.push({
    id: 'quote',
    quote: '第 4 段',
    at: sample.indexOf('第 4 段'),
    before: '',
    after: '',
    kind: 'highlight',
    color: '#ffcf46',
    memo: '读到这里 }{"tree":"🦊"',
    tags: ['批注'],
  })
}
fs.writeFileSync(file, sample)
fs.writeFileSync(state, JSON.stringify({ version: 1, started: true, records, tree, width: 242 }))
const started = performance.now()
const app = await launch([file], path.relative(root, profile))
const { page, errors, quit, rpc } = app
const disk = (suffix = '') => JSON.parse(readCheckpoint(state + suffix))
const view = page.locator('.scroll.scroller').first()
async function run() {
  await page.locator('.paper.read p').first().waitFor()
  console.log('open through first paragraph, ms', Math.round(performance.now() - started))
  await page.setViewportSize({ width: 1200, height: 780 })
  // Wait for the initial open to commit before measuring a pure scroll.
  const initial = await waitForWorkspace(state, (s) => s.layout)
  assert.equal(initial.layout.pane.doc, target)
  if (typing) {
    await page.locator('.paper.read p').first().dblclick()
    await page.locator('.paper.live').waitFor()
    await page.keyboard.press('Control+Home')
    await waitForWorkspace(state, (s) => s.layout.pane.mode === 'edit')
  }
  const cdp = await page.context().newCDPSession(page)
  const slow = process.argv.includes('--slow')
  if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const measure = process.argv.includes('--measure')
  await page.evaluate((measure) => {
    const stats = (window.stats = [])
    const pending = new Map()
    let lastFrame
    function tick() {
      // rAF timestamps can precede a blocking post. Compare actual callback times.
      lastFrame = performance.now()
      requestAnimationFrame(tick)
    }
    if (measure) requestAnimationFrame(tick)
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'state') return post(msg)
      // Withhold exactly one acknowledgement (not the write).
      const hold = window.hold
      window.hold = false
      const id = hold ? -msg.id : msg.id
      const len = Object.values(msg).reduce((n, v) => n + (typeof v === 'string' ? v.length : 0), 0)
      const t = performance.now()
      post(hold ? { ...msg, id } : msg)
      window.submitted = id
      const sample = { id, len, post: Math.round(performance.now() - t) }
      if (lastFrame !== undefined) {
        const before = lastFrame
        requestAnimationFrame(() => (sample.frame = Math.round(performance.now() - before)))
      }
      pending.set(id, { t, sample })
    }
    chrome.webview.addEventListener('message', ({ data }) => {
      const info = pending.get(data.id)
      if (!info) return
      pending.delete(data.id)
      if (data.id < 0)
        window.ack = () =>
          chrome.webview.dispatchEvent(new MessageEvent('message', { data: { ...data, id: -data.id } }))
      Object.assign(info.sample, {
        ack: Math.round(performance.now() - info.t),
        retry: data.result === false,
        error: data.error,
      })
      stats.push(info.sample)
    })
  }, measure)
  if (typing) {
    const start = disk().records[target].notes[0].at
    let prefix = ''
    for (const key of measure ? ['新', '甲', 'X', '一', '🦊', 'Y', '尾'] : ['新', '🦊', 'X']) {
      const total = await page.evaluate(() => window.stats.length)
      await page.keyboard.insertText(key)
      prefix += key
      await page.waitForFunction((i) => window.stats.length > i, total, { timeout: 6000 })
      const ws = disk()
      assert.equal(ws.unsaved[target].text, prefix + sample)
      const current = ws.records[target]
      assert.equal(current.notes[0].at, start + prefix.length)
      assert.equal(current.notes[0].memo, records[target].notes[0].memo)
      assert.deepEqual(current.codeSize, {
        [sample.indexOf('~~~') + prefix.length]: { width: 540, leading: 1.3 },
      })
      assert.equal(fs.readFileSync(file, 'utf8'), sample)
    }
    const total = await page.evaluate(() => window.stats.length)
    await page.waitForFunction((i) => window.stats.length > i, total, { timeout: 6000 })
    if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    if (measure) await page.evaluate(() => new Promise(requestAnimationFrame))
    const stats = await page.evaluate(() => window.stats)
    console.log('workspace typing', count, JSON.stringify(stats))
    assert.ok(
      stats.every((x) => x.len < 4096 && !x.error && !x.retry),
      'typing should not resend the library',
    )
    const ws = disk(),
      backup = disk('.bak')
    assert.deepEqual(ws.unsaved, {})
    assert.equal(backup.unsaved[target].text, prefix + sample)
    assert.deepEqual(ws.records, backup.records)
    assert.deepEqual(Object.keys(ws.records), Object.keys(records))
    assert.deepEqual(ws.records.d0, records.d0)
    const last = 'd' + (count - 1)
    assert.deepEqual(ws.records[last], records[last])
    assert.deepEqual(ws.tree, initial.tree)
    assert.deepEqual(ws.tree[0].children, items)
    assert.equal(fs.readFileSync(file, 'utf8'), prefix + sample)
    // A late reply to the previous draft must not confirm the wrong
    // metadata. The next small edit depends on both newer snapshots.
    if (!measure) {
      await page.evaluate(() => (window.hold = true))
      await page.keyboard.insertText('先')
      await page.waitForFunction(() => !!window.ack)
      const previous = await page.evaluate(() => window.submitted)
      await page.keyboard.insertText('后')
      await page.waitForFunction((id) => window.stats.at(-1).id !== id, previous)
      await page.evaluate(() => window.ack())
      const current = disk()
      assert.equal(current.unsaved[target].text, prefix + '先后' + sample)
      assert.equal(disk('.bak').unsaved[target].text, prefix + '先' + sample)
      assert.equal(current.records[target].notes[0].at, start + prefix.length + 2)
      const release = await lockSample(state)
      try {
        const id = await page.evaluate(() => window.submitted)
        await page.keyboard.insertText('新')
        await page.waitForFunction((id) => window.submitted !== id, id)
        const pending = await rpc('boot')
        assert.equal(pending.pendingWorkspace, true)
        const restored = JSON.parse(pending.state)
        assert.equal(restored.unsaved[target].text, prefix + '先后新' + sample)
        assert.equal(restored.records[target].notes[0].at, start + prefix.length + 3)
        assert.deepEqual(restored.tree, initial.tree)
      } finally {
        await release()
      }
      await page.waitForFunction(() => window.stats.at(-1).id === window.submitted)
      assert.ok(await page.evaluate(() => window.stats.at(-1).len < 4096 && !window.stats.at(-1).error))
      assert.equal(disk().unsaved[target].text, prefix + '先后新' + sample)
      await page.keyboard.press('Control+s')
      await waitForWorkspace(state, (w) => !w.unsaved[target])
      assert.equal(fs.readFileSync(file, 'utf8'), prefix + '先后新' + sample)
    }
    assert.deepEqual(errors, [])
    console.log('PASS active draft, note offsets, code dimensions, autosave and record order')
    return
  }
  const scroll = async (n) => {
    const start = await page.evaluate(() => window.stats.length)
    const y = await view.evaluate((el, n) => (el.scrollTop = n * 2900), n)
    await page.waitForFunction((i) => window.stats.slice(i).some((x) => !x.retry), start, { timeout: 6000 })
    const ws = disk(),
      last = 'd' + (count - 1)
    assert.ok(Math.abs(y - ws.layout.pane.spot.y) < 2)
    assert.equal(Object.keys(ws.records).length, count)
    assert.deepEqual(ws.records[last], records[last])
    assert.equal(ws.tree[0].children.length, count)
    assert.deepEqual(ws.unsaved, {})
    return ws
  }
  const points = measure ? [1, 3, 7, 2, 6, 5] : [1, 3, 2]
  for (const i of points) await scroll(i)
  if (measure) await page.evaluate(() => new Promise(requestAnimationFrame))
  if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  const stats = await page.evaluate(() => window.stats)
  console.log('workspace scroll', count, JSON.stringify(stats))
  assert.equal(stats.length, points.length)
  assert.ok(
    stats.slice(1).every((x) => x.len < 4096),
    'scroll should not resend the whole library',
  )
  const backup = disk('.bak')
  assert.equal(backup.layout.pane.spot.y, points.at(-2) * 2900)
  assert.deepEqual(backup.records, disk().records)
  await page
    .locator('.paper.read p')
    .first()
    .evaluate((p) => {
      const r = new Range()
      r.selectNodeContents(p)
      getSelection().removeAllRanges()
      getSelection().addRange(r)
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await page.getByRole('button', { name: '写心得' }).click()
  const memo = page.locator('.bubble textarea')
  await page.evaluate(() => (window.hold = true))
  await memo.fill('第一笔')
  await page.waitForFunction(() => !!window.ack)
  assert.equal(disk().records.d0.notes[0].memo, '第一笔')
  const latest = '第二笔 }{"tree": "📖"'
  await memo.fill(latest)
  await page.evaluate(() => window.ack())
  await page.locator('.bubble [aria-label="完成"]').click()
  const note = await scroll(4)
  assert.equal(note.records.d0.notes[0].memo, latest)
  assert.equal((await scroll(6)).records.d0.notes[0].memo, latest)
  assert.ok((await page.evaluate(() => window.stats.at(-1).len)) < 4096)
  // If the page disappears before a small scroll write can commit, its
  // replacement must see a full, current library and the pending position.
  const release = await lockSample(state)
  const previous = await page.evaluate(() => window.submitted)
  try {
    const y = await view.evaluate((el) => (el.scrollTop = 5100))
    await page.waitForFunction((id) => window.submitted !== id, previous)
    const boot = await rpc('boot')
    assert.equal(boot.pendingWorkspace, true)
    const pending = JSON.parse(boot.state)
    assert.equal(pending.records.d0.notes[0].memo, latest)
    assert.equal(pending.tree[0].children.length, count)
    assert.ok(Math.abs(y - pending.layout.pane.spot.y) < 2)
  } finally {
    await release()
  }
  await page.waitForFunction(() => window.stats.at(-1).id === window.submitted)
  assert.ok(Math.abs(5100 - disk().layout.pane.spot.y) < 2)
  // An independent complete write invalidates the native copy. An old
  // revision must cause a full retry, never a partial workspace on disk.
  await rpc('state', { json: JSON.stringify(disk()) })
  const again = await scroll(2)
  assert.equal(again.records.d0.notes[0].memo, latest)
  assert.deepEqual(disk('.bak').records, again.records)
  assert.equal(await page.evaluate(() => window.stats.filter((x) => x.retry).length), 1)
  assert.equal(await page.evaluate(() => window.stats.some((x) => x.error)), false)
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(file, 'utf8'), sample)
  console.log('PASS progress, complete backups, out-of-order note acknowledgement and cold cache')
}
try {
  await run()
} finally {
  await quit()
}
