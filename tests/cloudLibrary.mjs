import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { rewriteSample } from './driver.mjs'

export async function cloudLibrary({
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
  offline,
  failDelete,
}) {
  files.clear()
  const filesById = {}
  const leaf = (id) => ({ id: 'row-' + id, doc: id, children: [], name: '' })
  for (const [id, name, text] of [
    ['one', '甲.md', '共享字节'],
    ['two', '乙.md', '共享字节'],
    ['three', '丙.md', '丙的正文'],
    ['copy', '丙.md', '丙的正文'],
  ]) {
    const folder = id === 'three' ? path.join(dir, 'lib', 'UserData', '学习', '第二组') : path.join(dir, id)
    fs.mkdirSync(folder, { recursive: true })
    const file = path.join(folder, name)
    fs.writeFileSync(file, text)
    filesById[id] = {
      id,
      name,
      path: file,
      notes: [],
      tags: [],
      assets: [],
      userFile: id === 'three' || undefined,
    }
  }
  const tree = [
    { id: 'junmd-home', name: 'Home', children: [leaf('one')] },
    {
      id: 'db',
      name: '学习',
      children: [{ id: 'group', name: '第二组', children: [leaf('two'), leaf('three'), leaf('copy')] }],
    },
  ]
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true })
  fs.writeFileSync(state('lib'), JSON.stringify({ version: 1, tree, records: filesById }))
  let a = await start('lib', [filesById.one.path]),
    p = a.page
  const connect = async (page) => {
    if (page === p || page === q) await open(page)
    else await button(page, '连接坚果云').click()
    await fill(page)
    await button(page, '连接并同步').click()
    await wait(page)
  }
  await connect(p)
  await close(p)
  const row = (id) => p.locator('#row-' + id)
  await row('one').click()
  await row('two').click({ modifiers: ['Shift'] })
  await row('two').click({ button: 'right' })
  const add = p.locator('.menu').getByText('加入坚果云同步…', { exact: true })
  assert.equal(await add.count(), 1, 'Shift across folder headers must allow adding the selected files')
  await add.click()
  await button(p, '加入同步').click()
  await open(p)
  await wait(p)
  assert.equal(await p.locator('.treeRow .cloudMark').count(), 2)
  assert(!read('lib').records.three.cloud)
  console.log('PASS Shift across folder headers')
  await a.shot('sync-simple')
  await close(p)
  await button(p, '多选').click()
  await row('one').getByRole('checkbox').click()
  const member = p.locator('.multi .pickSync')
  assert.equal(await member.innerText(), '已加入')
  assert(await member.isDisabled())
  await row('one').getByRole('checkbox').click()
  await row('three').click()
  await row('copy').getByRole('checkbox').click()
  assert.equal(await p.locator('.treeRow [aria-checked=true]').count(), 2)
  await a.shot('sync-choose')
  await p.locator('.multi').getByRole('button', { name: '加入同步' }).click()
  await p.getByRole('dialog', { name: '加入坚果云同步？' }).getByRole('button', { name: '加入同步' }).click()
  await p.waitForFunction(() => document.querySelectorAll('.treeRow .cloudMark').length === 3)
  await open(p)
  await wait(p)
  assert(!read('lib').records.copy.cloud)
  const docs = (n) => Object.values(read(n).records).filter((m) => m.cloud)
  const one = read('lib').records.one.cloud.id
  const three = read('lib').records.three.cloud.id
  const object = (text) => base + 'objects/' + digest(text) + '.md'
  assert.equal(hits.filter(([op, url]) => op === 'PUT' && url === object('共享字节')).length, 1)
  const indexes = () =>
    [...files].filter(([k]) => /junmd-[a-f0-9]{32}\.json$/.test(k)).map(([k, v]) => [k, JSON.parse(v)])
  const refs = (id) => indexes().filter(([, v]) => v.links[id] === 0).length
  assert.equal(refs(one), 1)
  const existing = path.join(dir, '本机资料.md')
  fs.writeFileSync(existing, '共享字节')
  const b = await start('lib-b', [existing]),
    q = b.page
  await connect(q)
  assert.equal(docs('lib-b').length, 3)
  assert.equal(Object.values(read('lib-b').records).filter((m) => m.name === '乙.md').length, 1)
  assert(!docs('lib-b').some((m) => m.path === existing), 'independent local document should stay separate')
  assert.equal(refs(one), 2)
  const synced = (profile, id) => docs(profile).find((m) => m.cloud.id === id)
  const location = (profile, id) => {
    const doc = synced(profile, id).id
    function find(list, parents = []) {
      for (const node of list) {
        if (node.doc === doc) return parents
        const path = find(node.children, [...parents, node.name])
        if (path) return path
      }
    }
    return find(read(profile).tree)
  }
  const two = read('lib').records.two.cloud.id
  assert.deepEqual(location('lib-b', three), ['学习', '第二组'])
  assert.deepEqual(location('lib-b', two), ['学习', '第二组'])
  assert.deepEqual(location('lib-b', one), ['Home'])
  const originalTwo = synced('lib-b', two).path
  const before = hits.length
  await close(q)
  const group = q.locator('.treeRow').filter({ hasText: '第二组' })
  await group.press('F2')
  const edit = q.getByLabel('重命名分类')
  await edit.fill('进阶')
  await edit.press('Enter')
  await open(q)
  await sync(q)
  await sync(p)
  assert.deepEqual(location('lib', three), ['学习', '进阶'])
  assert.deepEqual(location('lib', two), ['学习', '进阶'])
  assert.equal(read('lib').tree[1].children.find((n) => n.id === 'group').children[0].doc, 'copy')
  await close(p)
  const from = await row('two').boundingBox(),
    to = await p.locator('#junmd-home').boundingBox()
  await p.mouse.move(from.x + 80, from.y + 16)
  await p.mouse.down()
  await p.mouse.move(from.x + 90, from.y + 16)
  await p.mouse.move(to.x + 80, to.y + 16)
  await p.waitForTimeout(220)
  await p.mouse.up()
  await open(p)
  await sync(p)
  await sync(q)
  assert.deepEqual(location('lib-b', two), ['Home'])
  assert.deepEqual(location('lib-b', three), ['学习', '进阶'])
  assert.equal(synced('lib-b', two).path, originalTwo)
  assert(!hits.slice(before).some(([, url]) => url.includes('/objects/')))
  await close(q)
  await b.shot('sync-folders')
  await q.locator('.treeRow').filter({ hasText: '进阶' }).press('F2')
  await edit.fill('专题')
  await edit.press('Enter')
  const original = synced('lib', three).path
  assert.equal(original, path.join(dir, 'lib', 'UserData', '学习', '进阶', '丙.md'))
  assert(!fs.existsSync(filesById.three.path))
  await rewriteSample(original, '丙的修改')
  await open(q)
  await sync(q)
  await sync(p)
  await sync(q, /等待授权/)
  await button(q, '允许自动写回').click()
  await wait(q)
  assert.deepEqual(location('lib', three), ['学习', '专题'])
  let finalPath = synced('lib', three).path
  assert.equal(finalPath, path.join(dir, 'lib', 'UserData', '学习', '专题', '丙.md'))
  assert(!fs.existsSync(original))
  assert.equal(fs.readFileSync(synced('lib-b', three).path, 'utf8'), '丙的修改')
  const unchanged = hits.length
  await sync(p)
  assert(!hits.slice(unchanged).some(([op]) => op === 'PUT'))
  const { space } = await a.rpc('cloudStatus', {})
  await assert.rejects(a.rpc('cloudObjectDelete', { space, key: '../other.md' }), /无效/)
  console.log('PASS text edits alongside a folder rename, no redundant PUT, invalid DELETE rejected')
  console.log(
    'PASS initial folders, separate local file, rename, move to Home and local siblings preserved without body transfers',
  )
  const deleteLocal = async (page, profile, id, expected) => {
    const target = synced(profile, id)
    await close(page)
    await page
      .locator('.treeRow.leaf .cloudMark')
      .locator('..')
      .filter({ hasText: target.name })
      .first()
      .click({ button: 'right' })
    await page
      .locator('.menu')
      .getByText(target.path.includes('\\UserData\\') ? '永久删除应用内文件…' : '永久删除原文件…')
      .click()
    await button(page, '永久删除').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert(!fs.existsSync(target.path))
    await open(page)
    await wait(page, expected)
    assert(!synced(profile, id))
  }
  offline(true)
  await deleteLocal(p, 'lib', one, /503/)
  assert.equal(refs(one), 2)
  await a.quit()
  offline(false)
  await close(q)
  await q.locator('.treeRow').filter({ hasText: '专题' }).press('F2')
  await edit.fill('下卷')
  await edit.press('Enter')
  await open(q)
  await sync(q)
  const startup = hits.length
  a = await start('lib')
  p = a.page
  await open(p)
  await wait(p)
  assert.deepEqual(location('lib', three), ['学习', '下卷'])
  assert(!hits.slice(startup).some(([, url]) => url.includes('/objects/')))
  console.log('PASS startup applied new folders and pending local deletion without another document transfer')
  assert.equal(refs(one), 1)
  await sync(p)
  assert(!synced('lib', one), 'local deletion must not be undone by a refresh')
  assert(fs.existsSync(synced('lib-b', one).path))
  const listing = async (page) => {
    const show = page.locator('.cloudListToggle')
    if ((await show.getAttribute('aria-expanded')) !== 'true') await show.click()
  }
  const entry = (page, name) => page.locator('.cloudFile').filter({ hasText: name })
  await listing(p)
  const restore = async (page, name) => {
    await entry(page, name).getByRole('button', { name: '恢复到本机' }).click()
    await wait(page)
  }
  await restore(p, '甲.md')
  assert.equal(refs(one), 2)
  assert.equal(fs.readFileSync(synced('lib', one).path, 'utf8'), '共享字节')
  assert(!fs.existsSync(filesById.one.path))
  await deleteLocal(p, 'lib', one)
  await deleteLocal(q, 'lib-b', one)
  assert.equal(refs(one), 0)
  const c = await start('lib-c'),
    r = c.page
  await connect(r)
  assert(!synced('lib-c', one))
  assert.deepEqual(location('lib-c', three), ['学习', '下卷'])
  finalPath = synced('lib', three).path
  await listing(r)
  assert.match(await entry(r, '甲.md').innerText(), /保留至/)
  await c.shot('sync-restore')
  await restore(r, '甲.md')
  assert.equal(refs(one), 1)
  assert(fs.existsSync(synced('lib-c', one).path))
  await deleteLocal(r, 'lib-c', one)
  const setAge = (days) => {
    for (const [k, v] of indexes()) {
      if (v.links[one] > 0) v.links[one] = Date.now() - 86400000 * days
      files.set(k, Buffer.from(JSON.stringify(v)))
    }
  }
  setAge(6.99)
  await sync(p)
  await listing(p)
  assert.equal(await entry(p, '甲.md').count(), 1)
  setAge(7.01)
  await sync(p)
  assert.equal(await entry(p, '甲.md').count(), 0)
  assert(files.has(object('共享字节')), 'the second document still needs these bytes')
  console.log(
    'PASS offline release, restore on original and third device, retention and shared object protection',
  )
  await sync(q)
  const pathB = synced('lib-b', three).path
  await rewriteSample(pathB, '尚未同步的改稿')
  const erase = async (page, name) => {
    await listing(page)
    await entry(page, name).getByRole('button', { name: '删除云端副本' }).click()
    await page
      .getByRole('dialog', { name: '删除云端副本？' })
      .getByRole('button', { name: '删除云端副本' })
      .click()
  }
  failDelete(true)
  await erase(p, '丙.md')
  await wait(p, /503/)
  assert(files.has(object('丙的正文')))
  failDelete(false)
  await sync(q)
  assert(!files.has(object('丙的正文')))
  assert(!synced('lib-b', three))
  assert.equal(fs.readFileSync(pathB, 'utf8'), '尚未同步的改稿')
  assert.equal(fs.readFileSync(finalPath, 'utf8'), '丙的修改')
  assert(!files.has(object('丙的修改')))
  await sync(p)
  await sync(r)
  assert(!synced('lib-c', three))
  assert(!files.has(object('尚未同步的改稿')))
  assert(
    hits
      .filter(([op]) => op === 'DELETE')
      .every(([, k]) => [object('丙的正文'), object('丙的修改')].includes(k)),
  )
  assert(!indexes().some(([, v]) => JSON.stringify(v).includes(dir)))
  const count = indexes().length
  await button(r, '断开连接').click()
  await r.getByRole('dialog', { name: '断开坚果云？' }).getByRole('button', { name: '断开连接' }).click()
  await fill(r)
  await button(r, '连接并同步').click()
  await wait(r)
  assert.equal(refs(two), 3)
  assert.equal(indexes().length, count)
  console.log('PASS reconnect preserved device identity and existing associations')
  console.log(
    'PASS deduplication, interrupted DELETE and cleanup from another device, unsent edits kept locally',
  )
}
