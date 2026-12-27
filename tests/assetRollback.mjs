import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { launch, root } from './driver.mjs'

// An unsuccessful Save As must not publish a partial set of pictures.
const errors = []
const png = fs.readFileSync('.build/app/ui/mark.png')
const hash = createHash('sha256').update(png).digest('hex').toUpperCase()
for (const scenario of ['changed', 'image', 'missing', 'redirect', 'success', 'legacy', 'relink']) {
  const dir = fs.mkdtempSync(path.join(root, 'rollback-'))
  const profile = path.join(dir, 'profile'),
    source = path.join(dir, '稿件.md')
  const folder = path.join(dir, '分享'),
    dest = path.join(folder, '副本.md')
  const imgs = path.join(folder, 'img')
  fs.mkdirSync(profile)
  fs.mkdirSync(path.join(dir, 'img'))
  fs.mkdirSync(folder)
  if (scenario === 'redirect') {
    const real = path.join(dir, '其他目录')
    fs.mkdirSync(real)
    fs.symlinkSync(real, imgs, 'junction')
  } else fs.mkdirSync(imgs)
  const names = ['1', '2', '3'].map((n) => 'jun-' + n.repeat(32) + '.png')
  const assets = names.map((name) => ({ path: path.join(dir, 'img', name), hash }))
  for (const asset of assets) fs.writeFileSync(asset.path, png)
  const raw = names.map((n) => '![图](img/' + n + ')').join('\n\n')
  fs.writeFileSync(source, raw)
  const previous = path.join(dir, '原位置', '稿件.md')
  const moved = scenario === 'legacy' || scenario === 'relink'
  const oldPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  if (moved) {
    fs.mkdirSync(path.join(dir, '原位置', 'img'), { recursive: true })
    for (const asset of assets) {
      asset.path = path.join(dir, '原位置', 'img', path.basename(asset.path))
      asset.hash = createHash('sha256').update(oldPng).digest('hex').toUpperCase()
      fs.writeFileSync(asset.path, oldPng)
    }
  }
  const opened = scenario === 'relink' ? previous : source
  if (scenario === 'relink') fs.writeFileSync(opened, raw)
  fs.writeFileSync(
    path.join(profile, 'workspace.json'),
    JSON.stringify({
      version: 1,
      started: true,
      records: { d: { id: 'd', path: opened, name: '稿件.md', notes: [], tags: [], assets } },
    }),
  )
  if (scenario !== 'redirect' && !moved) fs.writeFileSync(path.join(imgs, names[0]), png)
  if (scenario === 'image') fs.writeFileSync(path.join(imgs, names[2]), '其他内容')
  if (scenario === 'changed') fs.writeFileSync(dest, '外部改稿')
  const before = fs.readdirSync(imgs)
  const { page, delay, quit, errors: pageErrors } = await launch([opened], path.relative(root, profile))
  try {
    await page.waitForFunction(
      () => [...document.querySelectorAll('.photo img')].filter((i) => i.naturalWidth).length === 3,
    )
    if (scenario === 'missing') fs.renameSync(assets[2].path, assets[2].path + '.old')
    await page.evaluate(
      ({ path, source }) => {
        const native = chrome.webview,
          send = native.postMessage.bind(native)
        native.postMessage = (m) => {
          if (m.op === 'choose') {
            native.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: [source] } }))
            return
          }
          if (m.op !== 'destination') return send(m)
          native.dispatchEvent(
            new MessageEvent('message', { data: { id: m.id, result: { path, hash: '' } } }),
          )
        }
      },
      { path: dest, source },
    )
    if (scenario === 'relink') {
      fs.renameSync(previous, previous + '.old')
      await page.getByRole('button', { name: '重新定位', exact: true }).click({ timeout: 5000 })
      await page.waitForFunction(
        () => [...document.querySelectorAll('.photo img')].filter((i) => i.naturalWidth > 1).length === 3,
      )
    }
    await page.keyboard.press('Control+Shift+s')
    await page.waitForFunction(
      () =>
        document.querySelector('.problem') ||
        document.querySelector('.filename')?.textContent.includes('副本.md'),
    )
    await delay(150)
    const failed = await page.getByRole('button', { name: '重新另存' }).isVisible()
    const left = fs.readdirSync(imgs)
    const ok =
      scenario === 'success' || moved
        ? !failed &&
          JSON.stringify(left.sort()) === JSON.stringify(names) &&
          names.every((n) => fs.readFileSync(path.join(imgs, n)).equals(png))
        : failed && JSON.stringify(left.sort()) === JSON.stringify(before.sort())
    console.log(scenario, 'stopped', failed, 'images before/after', before.length, left.length)
    if (!ok) errors.push(scenario)
    assert.equal(fs.readFileSync(source, 'utf8'), raw)
    if (scenario !== 'redirect' && !moved) assert.deepEqual(fs.readFileSync(path.join(imgs, names[0])), png)
    if (scenario === 'image') assert.equal(fs.readFileSync(path.join(imgs, names[2]), 'utf8'), '其他内容')
    if (scenario === 'changed') assert.equal(fs.readFileSync(dest, 'utf8'), '外部改稿')
    else if (failed) assert(!fs.existsSync(dest))
    if (moved) for (const asset of assets) assert.deepEqual(fs.readFileSync(asset.path), oldPng)
    if (scenario === 'success' || moved) {
      assert.equal(fs.readFileSync(dest, 'utf8'), raw)
    }
    assert.deepEqual(pageErrors, [])
  } finally {
    await quit()
  }
}
assert.deepEqual(errors, [])
