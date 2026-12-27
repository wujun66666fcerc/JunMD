import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { rewriteSample } from './driver.mjs'

export async function cloudImages({
  dir,
  start,
  files,
  digest,
  button,
  fill,
  wait,
  open,
  close,
  hits,
  read,
  sync,
}) {
  const folder = '随文图测试'
  const base = '/dav/' + folder + '/'
  const source = path.join(dir, 'originals')
  const oldName = '图文旧稿.md'
  const newName = '多图稿.md'
  const oldText = '\ufeff# 旧稿\r\n\r\n![插图](images/普通名称.png)\r\n'
  const nested = 'images/子目录/图 A.png',
    plain = 'img/带 空格.png'
  const newText = [
    '# 多图稿',
    '![插图](./images/子目录/%E5%9B%BE%20A.png)',
    '![标记](<img/带 空格.png>)',
    '![复用](<./images/子目录/图 A.png>)',
    '~~~md\n![示例](images/示例.png)\n~~~',
  ].join('\n\n')
  const file = path.join(source, oldName)
  const oldImage = 'images/普通名称.png'
  const sample = (width) =>
    new Resvg(fs.readFileSync('tests/sample.svg'), { fitTo: { mode: 'width', value: width } })
      .render()
      .asPng()
  const write = (root, name, data) => {
    const to = path.join(root, name)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.writeFileSync(to, data)
    return to
  }
  const connect = async (p) => {
    await fill(p)
    await p.getByLabel('云端目录', { exact: true }).fill(folder)
    await button(p, '连接并同步').click()
    await wait(p)
  }
  const row = (p, name) => p.locator('.treeRow.leaf').filter({ hasText: name })
  const add = async (p, name, hold, fail = false) => {
    await close(p)
    await row(p, name).click({ button: 'right' })
    await p.locator('.menu').getByText('加入坚果云同步…').click()
    const from = hits.length
    // Keep a previous successful sync visible until the user confirms.
    // Stop once at either the original file check or local consent write.
    await p.evaluate(
      ({ hold, name }) => {
        const send = chrome.webview.postMessage.bind(chrome.webview)
        chrome.webview.postMessage = (m) => {
          if (
            m.op !== hold ||
            (hold === 'state' &&
              !Object.values(JSON.parse(m.json).records).some((d) => d.name === name && d.cloud))
          )
            return send(m)
          chrome.webview.postMessage = send
          window.finishCheck = (fail) => {
            delete window.finishCheck
            if (!fail) return send(m)
            chrome.webview.dispatchEvent(
              new MessageEvent('message', { data: { id: m.id, error: '本机授权写入失败' } }),
            )
          }
        }
      },
      { hold, name },
    )
    await button(p, '加入同步').click()
    if (hold === 'cloudInspect') {
      await row(p, name).click({ button: 'right' })
      assert(await p.locator('.menu button').filter({ hasText: '加入坚果云同步…' }).isDisabled())
      await p.keyboard.press('Escape')
    }
    await open(p)
    await p.waitForFunction(() => !!window.finishCheck)
    try {
      assert.match(await p.locator('.cloudState [role=status]').innerText(), /正在同步/)
      assert(await button(p, '立即同步').isDisabled())
      assert(await button(p, '断开连接').isDisabled())
      assert.equal(documents(name).length, 0)
      if (hold === 'cloudInspect') {
        await a.shot('cloud-preparing')
        await button(p, '暂停自动同步').click()
      }
    } finally {
      await p.evaluate((fail) => window.finishCheck(fail), fail)
    }
    if (fail) {
      await p.locator('.toast').filter({ hasText: '本机授权写入失败' }).waitFor()
      assert(!item(name, 'images-a'))
      assert(await button(p, '立即同步').isEnabled())
      await close(p)
      await button(p, '设置中心').click()
      assert.equal(await p.getByRole('tab', { selected: true }).innerText(), '云端同步')
      assert.match(
        await p.locator('.cloudState [role=status].error').innerText(),
        /未加入同步.*本机授权写入失败/,
      )
      assert.deepEqual(traffic(from), [])
      await a.shot('cloud-enroll-error')
      return
    }
    if (hold === 'cloudInspect') {
      await wait(p, /已暂停自动同步/)
      assert.deepEqual(traffic(from), [])
      assert(item(name, 'images-a')?.cloud.writeBack)
      await button(p, '恢复自动同步').click()
    }
    await wait(p)
  }
  const documents = (name) =>
    [...files]
      .filter(([url]) => url.startsWith(base) && url.endsWith('.json'))
      .flatMap(([, bytes]) => JSON.parse(bytes).docs ?? [])
      .filter((doc) => doc.name === name)
  const item = (name, profile = 'images-b') =>
    Object.values(read(profile).records).find((m) => m.name === name && m.cloud)
  const mtime = (f) => fs.statSync(f, { bigint: true }).mtimeNs
  const traffic = (from) => hits.slice(from).filter(([, url]) => url.startsWith(base))
  const show = async (p, name) => {
    await close(p)
    await row(p, name).click()
    await p.locator('.paper.read').waitFor()
  }
  const visible = async (p, n) => {
    await p.waitForFunction(
      (n) => {
        const images = [...document.querySelectorAll('.paper.read .photo img')]
        return (
          images.length === n &&
          images.every(
            (img) =>
              img.naturalWidth > 0 && img.getBoundingClientRect().height > 0 && !img.closest('.failed'),
          )
        )
      },
      n,
      { timeout: 4500 },
    )
  }
  const stable = async (p, q) => {
    const from = hits.length
    for (const page of [p, q, p, q]) await sync(page)
    assert.deepEqual(
      traffic(from).filter(([op, url]) => op === 'PUT' || url.includes('objects/')),
      [],
    )
  }
  write(source, oldName, oldText)
  const fresh = write(source, newName, newText)
  const left = sample(121),
    right = sample(92)
  write(source, nested, left)
  write(source, plain, right)
  write(source, 'images/示例.png', sample(60))
  write(source, 'images/未引用.png', sample(69))
  const a = await start('images-a', [fresh, file])
  const p = a.page
  await open(p)
  await connect(p)
  await add(p, oldName, 'cloudInspect')
  assert.equal(documents(oldName)[0].attachments?.length ?? 0, 0)
  const b = await start('images-b')
  const q = b.page
  await button(q, '连接坚果云').click()
  await connect(q)
  const copy = item(oldName).path
  const received = path.dirname(copy)
  const originalTime = mtime(file),
    copyTime = mtime(copy)
  await show(q, oldName)
  await q.locator('.paper .photo.failed').waitFor()
  await b.shot('cloud-image-before')
  await open(q)
  await show(p, oldName)
  await p.locator('.paper .photo.failed').waitFor()
  await open(p)
  const first = sample(88)
  write(source, oldImage, first)
  const repair = hits.length
  await sync(p)
  await sync(q)
  const local = path.join(received, oldImage)
  assert(fs.existsSync(local), 'old Markdown downloaded without its referenced images/普通名称.png')
  assert.deepEqual(fs.readFileSync(local), first)
  assert.deepEqual(documents(oldName)[0].attachments, [{ name: oldImage, hash: digest(first) }])
  assert.equal(mtime(file), originalTime)
  assert.equal(mtime(copy), copyTime)
  assert.equal(fs.readFileSync(copy, 'utf8'), oldText)
  assert.notEqual(item(oldName).cloud.writeBack, true)
  assert.deepEqual(item(oldName).assets, [], 'a relative link does not grant ownership of the file')
  assert(!traffic(repair).some(([op, url]) => op === 'PUT' && url.endsWith('.md')))
  await close(q)
  await visible(q, 1)
  await b.shot('cloud-image-after')
  await open(q)
  await close(p)
  await visible(p, 1)
  await a.shot('cloud-image-original')
  await open(p)
  await stable(p, q)
  console.log('PASS automatic attachment repair on two unchanged Markdown copies and an open failed image')

  await add(p, newName, 'state', true)
  await add(p, newName, 'state')
  console.log('PASS enrollment status through inspection, pause, failed consent checkpoint and retry')
  assert.equal(item(newName, 'images-a').cloud.writeBack, true)
  const published = documents(newName)[0]
  assert.deepEqual(published.images, [])
  assert.deepEqual(published.attachments.map((x) => x.name).sort(), [nested, plain].sort())
  for (const [name, bytes] of [
    [nested, left],
    [plain, right],
  ]) {
    const hash = digest(bytes)
    assert.deepEqual(
      published.attachments.find((x) => x.name === name),
      { name, hash },
    )
    assert.deepEqual(files.get(base + 'objects/' + hash + '.png'), bytes)
  }
  assert(!JSON.stringify(published).includes(path.basename(dir)))
  const object = base + 'objects/' + digest(left) + '.png'
  files.set(object, right)
  await sync(q, /校验失败/)
  assert.equal(item(newName), undefined)
  files.set(object, left)
  await sync(q)
  const other = item(newName).path
  const receiver = path.dirname(other)
  assert.equal(fs.readFileSync(other, 'utf8'), newText)
  assert.deepEqual(fs.readFileSync(path.join(receiver, nested)), left)
  assert.deepEqual(fs.readFileSync(path.join(receiver, plain)), right)
  assert(!fs.existsSync(path.join(receiver, 'images/示例.png')))
  assert(!fs.existsSync(path.join(receiver, 'images/未引用.png')))
  await show(q, newName)
  await visible(q, 3)
  await b.shot('cloud-image-subdirs')
  await open(q)
  const reverse = 'images/反向.png',
    back = sample(65)
  write(receiver, reverse, back)
  let changed = newText + '\n\n![反向](' + reverse + ')'
  await rewriteSample(other, changed)
  await sync(q)
  await sync(p)
  assert.equal(fs.readFileSync(fresh, 'utf8'), changed)
  assert.deepEqual(fs.readFileSync(path.join(source, reverse)), back)
  await stable(p, q)
  console.log('PASS encoded and quoted img/images paths, duplicate references, reverse sync and idle scans')

  // The author adds a link without supplying its bytes. A file already
  // present on the receiving machine is private, even with body write-back.
  const privateName = 'images/本地私图.png'
  const secret = sample(73),
    supplied = sample(77)
  const privatePath = write(source, privateName, secret)
  const privacyStart = hits.length
  changed += '\n\n![](' + privateName + ')'
  await rewriteSample(other, changed)
  await sync(q)
  await sync(p)
  assert.equal(fs.readFileSync(fresh, 'utf8'), changed)
  assert.equal(item(newName, 'images-a').cloud.writeBack, true)
  assert.deepEqual(fs.readFileSync(privatePath), secret)
  assert(!fs.existsSync(path.join(receiver, privateName)))
  await stable(p, q)
  assert(!documents(newName).some((d) => d.attachments?.some((x) => x.name === privateName)))
  // Editing unrelated prose does not turn a received link into a locally supplied photo.
  changed += '\n\n甲仅修改文字。'
  await rewriteSample(fresh, changed)
  await sync(p)
  assert(
    !traffic(privacyStart).some(([, url]) => url.includes(digest(secret))),
    'private image uploaded on text edit',
  )
  assert(!documents(newName).some((d) => d.attachments?.some((x) => x.name === privateName)))
  await sync(q, /等待授权/)
  await button(q, '允许自动写回').click()
  await wait(q)
  assert.equal(fs.readFileSync(other, 'utf8'), changed)
  assert(!fs.existsSync(path.join(receiver, privateName)))
  const contentTime = mtime(other)
  write(receiver, privateName, supplied)
  await sync(q)
  assert.equal(mtime(other), contentTime)
  assert.deepEqual(files.get(base + 'objects/' + digest(supplied) + '.png'), supplied)
  await sync(p, /同名|图片冲突|图片已存在/)
  assert.deepEqual(fs.readFileSync(privatePath), secret)
  const preserved = path.join(source, 'images', '保留的私图.png')
  fs.renameSync(privatePath, preserved)
  await sync(p)
  assert.deepEqual(fs.readFileSync(privatePath), supplied)
  assert.deepEqual(fs.readFileSync(preserved), secret)
  await stable(p, q)
  assert(!traffic(privacyStart).some(([, url]) => url.includes(digest(secret))))
  console.log('PASS incoming bare link never uploads a private image, author can supply the real image later')

  const shared = 'images/重名.png'
  const original = sample(51),
    incoming = sample(54)
  const occupied = write(source, shared, original)
  write(receiver, shared, incoming)
  await rewriteSample(other, changed + '\n\n![同名](' + shared + ')')
  await sync(q)
  assert.equal(item(newName, 'images-a').cloud.writeBack, true)
  await sync(p, /同名|图片冲突|图片已存在/)
  assert.deepEqual(fs.readFileSync(occupied), original)
  assert.equal(fs.readFileSync(fresh, 'utf8'), changed)
  assert.deepEqual(fs.readFileSync(path.join(receiver, shared)), incoming)
  console.log('PASS different local image with the same name blocks even an authorized body write')

  // The bridge gets the validated image list from both manifest fields.
  // It must also check the target when asked to repair an existing file.
  const { space } = await b.rpc('cloudStatus')
  const invalid = (name) =>
    b.rpc('cloudPull', {
      space,
      path: copy,
      expected: digest(oldText),
      name: oldName,
      hash: digest(oldText),
      images: [{ name, hash: digest(first) }],
    })
  for (const name of ['../越界.png', 'images/../../越界.png', 'images/%2e%2e/越界.png', 'images/伪装.md']) {
    await assert.rejects(invalid(name), /图片|附件|路径|名称|无效|目录/)
  }
  const outside = path.join(dir, 'outside')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, path.join(received, 'images', '链接'), 'junction')
  await assert.rejects(invalid('images/链接/越界.png'), /链接|联接|路径|目录/)
  await assert.rejects(
    b.rpc('cloudPhotos', { space, path: copy, names: ['images/链接/越界.png'] }),
    /链接|联接/,
  )
  assert.deepEqual(fs.readdirSync(outside), [])
  assert(!fs.existsSync(path.join(received, '..', '越界.png')))
  assert(!fs.existsSync(path.join(received, 'images', '伪装.md')))
  assert.equal(fs.readFileSync(copy, 'utf8'), oldText)
  console.log('PASS attachment traversal, non-image names and directory junctions rejected')

  // A valid path alone does not allow an unrelated attachment to be downloaded.
  const writer = '8'.repeat(32)
  const forged = {
    id: '7'.repeat(32),
    name: '无关附件.md',
    clock: { [writer]: 1 },
    hash: digest(oldText),
    images: [],
    attachments: [{ name: 'images/未引用.png', hash: digest(first) }],
  }
  files.set(
    base + 'junmd-' + writer + '.json',
    Buffer.from(JSON.stringify({ version: 1, writer, docs: [forged] })),
  )
  const before = hits.length
  await sync(q, /与文档引用不一致/)
  assert.equal(item(forged.name), undefined)
  assert(!traffic(before).some(([, url]) => url.endsWith('.png')))
  console.log('PASS unreferenced attachment refused before image download')
  await a.quit()
  await b.quit()
}
