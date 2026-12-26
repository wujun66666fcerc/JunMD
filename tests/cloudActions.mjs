import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

export async function cloudActions({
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
  pair,
  paired,
}) {
  files.clear()
  const create = async (profile, text, archived = false, modified) => {
    const home = path.join(dir, profile)
    fs.mkdirSync(home)
    const file = path.join(home, '笔记.md')
    fs.writeFileSync(file, text)
    if (modified) fs.utimesSync(file, new Date(modified), new Date(modified))
    const tree = [
      {
        id: 'junmd-home',
        name: 'Home',
        children: [
          { id: 'draft', doc: 'mine', name: '', children: [] },
          { id: 'group', name: '存档', children: [] },
        ],
      },
    ]
    const records = { mine: { id: 'mine', name: '笔记.md', path: file, notes: [], tags: [], assets: [] } }
    if (archived) tree[0].children[1].children.push(tree[0].children.shift())
    fs.writeFileSync(state(profile), JSON.stringify({ version: 1, tree, records }))
    const app = await start(profile, [file])
    await open(app.page)
    await fill(app.page)
    await button(app.page, '连接并同步').click()
    return app
  }
  const add = async (page) => {
    await page.locator('#draft').click({ button: 'right' })
    await page.locator('.menu').getByText('加入坚果云同步…').click()
    await button(page, '加入同步').click()
  }
  const a = await create('act-a', '原稿'),
    p = a.page
  await wait(p)
  await close(p)
  const b = await create('act-b', '另一份'),
    q = b.page
  await wait(q)
  await close(q)
  await add(p)
  await open(p)
  await wait(p)
  const members = (profile) => Object.values(read(profile).records).filter((m) => m.cloud)
  const conflict = async (page) => {
    const dialog = page.getByRole('dialog', { name: '同步同名文档？' })
    await dialog.waitFor({ timeout: 3500 })
    assert.match(await dialog.innerText(), /Home.*笔记.md.*修改时间/)
    await dialog.getByRole('button', { name: '取消' }).click()
  }
  const before = hits.length
  await add(q)
  await q.getByRole('dialog', { name: '同步同名文档？' }).waitFor()
  await b.shot('cloud-name')
  await conflict(q)
  await open(q)
  await wait(q, /等待授权/)
  await close(q)
  assert.equal(members('act-b').length, 0)
  assert(!hits.slice(before).some(([op, k]) => op === 'PUT' || k.includes('objects/')))
  assert.equal(fs.readFileSync(read('act-b').records.mine.path, 'utf8'), '另一份')
  console.log('PASS stale scan requested permission for same-folder names before transfer')
  const mark = hits.length
  const c = await create('act-c', '原稿'),
    r = c.page
  await wait(r)
  assert.equal(members('act-c').length, 1)
  assert.equal(members('act-c')[0].cloud.id, members('act-a')[0].cloud.id)
  assert.equal(members('act-c')[0].path, path.join(dir, 'act-c', '笔记.md'))
  assert(
    !hits.slice(mark).some(([op, k]) => ['GET', 'PUT'].includes(op) && k.includes('objects/')),
    JSON.stringify(hits.slice(mark)),
  )
  assert.equal(Object.keys(read('act-c').records).length, 1)
  await c.quit()
  const d = await create('act-d', '原稿', true)
  await wait(d.page)
  assert(!read('act-d').records.mine.cloud)
  assert.equal(members('act-d').length, 1)
  await close(d.page)
  const separate = hits.length
  await add(d.page)
  await open(d.page)
  await wait(d.page)
  const twins = members('act-d')
  assert.equal(twins.length, 2)
  assert.equal(new Set(twins.map((m) => m.cloud.id)).size, 2)
  assert(!hits.slice(separate).some(([op, k]) => op === 'PUT' && k.endsWith('.md')))
  const localCopy = read('act-d').records.mine.path
  await d.page.locator('.cloudListToggle').click()
  await d.page
    .locator('.cloudFile')
    .filter({ hasText: '存档' })
    .getByRole('button', { name: '删除云端副本' })
    .click()
  await d.page
    .getByRole('dialog', { name: '删除云端副本？' })
    .getByRole('button', { name: '删除云端副本' })
    .click()
  await wait(d.page)
  assert.equal(fs.readFileSync(localCopy, 'utf8'), '原稿')
  assert.equal(members('act-d').length, 1)
  await d.quit()
  console.log('PASS identical files in distinct folders use distinct IDs and share body bytes')
  await q.locator('#draft').press('F2')
  const edit = q.getByLabel('重命名文件')
  await edit.fill('随笔')
  await edit.press('Enter')
  await q.locator('#draft').filter({ hasText: '随笔.md' }).waitFor()
  await add(q)
  await open(q)
  await wait(q)
  assert.equal(members('act-b').length, 2)
  await sync(p)
  assert.equal(members('act-a').length, 2)
  console.log('PASS identical file joined on connect without body transfer, rename and retry succeeded')
  await close(q)
  await button(q, '多选').click()
  await button(q, '全选').click()
  const bar = q.locator('.multi')
  await bar.getByRole('button', { name: '删除本机文件' }).click()
  await q
    .getByRole('dialog', { name: /永久删除 2/ })
    .getByText('取消')
    .click()
  assert.equal(members('act-b').length, 2)
  await b.shot('batch-actions')
  await bar.getByRole('button', { name: '删除本机文件' }).click()
  await button(q, '永久删除').click()
  await q.getByRole('dialog').waitFor({ state: 'hidden' })
  await open(q)
  await wait(q)
  assert.equal(members('act-b').length, 0)
  assert(members('act-a').every((m) => fs.existsSync(m.path)))
  await q.locator('.cloudListToggle').click()
  const row = (page, name) => page.locator('.cloudFile').filter({ hasText: name })
  await row(q, '笔记.md').getByRole('button', { name: '恢复到本机' }).click()
  await wait(q)
  assert.equal(members('act-b').length, 1)
  await b.shot('cloud-manage')
  await row(q, '笔记.md').getByRole('button', { name: '删除本机文件' }).click()
  await button(q, '永久删除').click()
  await wait(q)
  await q.getByRole('dialog', { name: /永久删除/ }).waitFor({ state: 'hidden' })
  await row(q, '笔记.md').getByRole('button', { name: '恢复到本机' }).waitFor()
  assert.equal(members('act-b').length, 0)
  await sync(p)
  assert.equal(members('act-a').length, 2)
  console.log('PASS cancel and batch local delete, unified restore and delete kept other device originals')
  await close(p)
  assert.equal(await p.getByRole('button', { name: '云端同步', exact: true }).count(), 0)
  assert.equal(await button(p, '立即同步坚果云').count(), 1)
  const originals = members('act-a').map((m) => [m.path, fs.readFileSync(m.path)])
  await p.locator('#draft').click({ button: 'right' })
  await p.locator('.menu').getByText('管理同步…').click()
  await row(p, '笔记.md').getByRole('button', { name: '删除本机文件' }).waitFor()
  await close(p)
  await button(p, '多选').click()
  await button(p, '全选').click()
  const more = async () => {
    await p.locator('.multi').getByRole('button', { name: '更多' }).click()
    for (const label of ['复制完整路径', '复制文件', '从文档库移除'])
      assert.equal(await p.locator('.menu').getByText(label, { exact: true }).count(), 1)
    await p.locator('.menu').getByText('删除云端副本…').click()
    return p.getByRole('dialog', { name: '删除 2 篇云端副本？' })
  }
  const prompt = await more()
  assert.match(await prompt.innerText(), /随笔.md/)
  await prompt.getByRole('button', { name: '取消' }).click()
  assert.equal(members('act-a').length, 2)
  const second = await more()
  await second.getByRole('button', { name: '删除云端副本' }).click()
  await open(p)
  await wait(p)
  await sync(q)
  assert.equal(members('act-a').length, 0)
  assert.equal(await q.locator('.cloudFile').count(), 0)
  for (const [path, data] of originals) assert.deepEqual(fs.readFileSync(path), data)
  console.log('PASS settings shortcut, batch cloud deletion confirmation and local originals')
  await a.quit()
  await b.quit()
  files.clear()
  const now = Date.now() - 60000
  const x = await create('race-a', '第一次甲', false, now)
  const y = await create('race-b', '第一次乙', false, now + 1000)
  const pp = x.page,
    qq = y.page
  await Promise.all([wait(pp), wait(qq)])
  await Promise.all([close(pp), close(qq)])
  pair()
  await Promise.all([add(pp), add(qq)])
  await Promise.all([open(pp), open(qq)])
  await Promise.all([wait(pp), wait(qq)])
  assert(paired())
  await sync(pp)
  await sync(qq)
  const id = members('race-a')[0].cloud.id
  assert.equal(members('race-b')[0].cloud.id, id)
  const original = (n) => fs.readFileSync(read(n).records.mine.path, 'utf8')
  assert.equal(original('race-a'), '第一次乙')
  assert.equal(original('race-b'), '第一次乙')
  const newer = await create('join-newer', '后来的本机', false, now + 2000)
  await wait(newer.page, /等待授权/)
  assert.equal(members('join-newer').length, 0)
  assert.equal(original('race-a'), '第一次乙')
  await button(newer.page, '按时间同步').click()
  await wait(newer.page)
  await sync(pp)
  assert.equal(original('race-a'), '后来的本机')
  const older = await create('join-older', '很早的本机', false, now - 5000)
  await wait(older.page, /等待授权/)
  assert.equal(original('join-older'), '很早的本机')
  await button(older.page, '按时间同步').click()
  await wait(older.page)
  assert.equal(original('join-older'), '后来的本机')
  await sync(qq)
  for (const profile of ['race-a', 'race-b', 'join-newer', 'join-older']) {
    assert.equal(members(profile).length, 1)
    assert.equal(members(profile)[0].cloud.id, id)
    assert.equal(original(profile), '后来的本机')
  }
  const quiet = hits.length
  for (const app of [x, y, newer, older]) await sync(app.page)
  assert(!hits.slice(quiet).some(([op, k]) => op === 'PUT' || k.includes('objects/')))
  console.log(
    'PASS simultaneous first joins, automatic same-folder matching, both directions and four-device convergence',
  )
  const tie = Date.now() - 1000
  for (const [profile, text] of [
    ['race-a', '同时甲'],
    ['race-b', '同时乙'],
    ['join-older', '未上传的丙'],
  ]) {
    const time = new Date(profile === 'join-older' ? tie - 500 : tie)
    const path = read(profile).records.mine.path
    fs.writeFileSync(path, text)
    fs.utimesSync(path, time, time)
  }
  pair()
  await Promise.all([sync(pp), sync(qq)])
  assert(paired())
  await sync(older.page, /冲突/)
  await button(older.page, '保留两份').click()
  await wait(older.page, /待同步|已同步/)
  await sync(older.page)
  const copies = Object.values(read('join-older').records).map((m) => fs.readFileSync(m.path, 'utf8'))
  assert.deepEqual(copies.sort(), ['同时甲', '同时乙', '未上传的丙'].sort())
  const winner = original('join-older')
  const stale = read('join-older').records.mine.path
  fs.utimesSync(stale, new Date(tie - 5000), new Date(tie - 5000))
  await close(older.page)
  await older.page.locator('#draft').press('F2')
  const rename = older.page.getByLabel('重命名文件')
  await rename.fill('保留时间')
  await rename.press('Enter')
  await older.page.locator('#draft').filter({ hasText: '保留时间.md' }).waitFor()
  await open(older.page)
  await sync(older.page)
  assert.equal(members('join-older')[0].cloud.base.modified, tie)
  const olderPath = read('join-newer').records.mine.path
  fs.writeFileSync(olderPath, '早于赢家的改稿')
  fs.utimesSync(olderPath, new Date(tie - 100), new Date(tie - 100))
  await sync(newer.page)
  assert.equal(original('join-newer'), winner)
  console.log('PASS three-way tie preserves unsent original and rename never backdates the winner')
}
