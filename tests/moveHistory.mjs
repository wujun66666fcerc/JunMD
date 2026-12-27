import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { launch, root, rewriteSample } from './driver.mjs'

const failed = []
function check(name, test) {
  console.log(test ? 'PASS' : 'FAIL', name)
  if (!test) failed.push(name)
}
for (const mode of ['undo', 'changed', 'shared', 'rename']) {
  const dir = fs.mkdtempSync(path.join(root, 'move-history-'))
  const profile = path.join(dir, 'profile')
  const home = path.join(profile, 'UserData', 'Home')
  const target = path.join(profile, 'UserData', '归档')
  fs.mkdirSync(path.join(home, 'img'), { recursive: true })
  const png = fs.readFileSync('.build/app/ui/mark.png')
  const hash = createHash('sha256').update(png).digest('hex').toUpperCase()
  const file = path.join(home, '游记.md'),
    dest = path.join(target, '游记.md')
  const rel = 'img/jun-' + 'a'.repeat(32) + '.png'
  const asset = path.join(home, rel),
    copy = path.join(target, rel)
  const raw = '![图](' + rel + ')'
  const body = '新的正文'
  fs.writeFileSync(asset, png)
  fs.writeFileSync(file, raw)
  const records = {}
  const entries = (mode === 'shared' ? ['游记.md', '行程.md'] : ['游记.md']).map((name, i) => {
    const id = 'doc' + i
    const src = path.join(home, name)
    fs.writeFileSync(src, raw)
    records[id] = {
      id,
      name,
      path: src,
      tags: [],
      notes: [],
      userFile: true,
      assets: [{ path: asset, hash }],
    }
    return { id: 'item' + i, name: '', doc: id, children: [] }
  })
  fs.writeFileSync(
    path.join(profile, 'workspace.json'),
    JSON.stringify({
      version: 1,
      started: true,
      records,
      tree: [
        {
          id: 'junmd-home',
          name: 'Home',
          children: [{ id: 'folder', name: '草稿', children: [] }, ...entries],
        },
        { id: 'archive', name: '归档', children: [] },
      ],
    }),
  )
  const { page, quit, delay, errors } = await launch([file], path.relative(root, profile))
  const key = (k) => page.keyboard.press(k)
  const writer = page.locator('.writer')
  const drag = async () => {
    const a = await page.locator('#item0').boundingBox()
    const b = await page.locator('#archive').boundingBox()
    await page.mouse.move(a.x + 79, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 79, b.y + b.height / 2, { steps: 6 })
    await delay(170)
    await page.mouse.up()
  }
  try {
    await page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth)
    if (mode === 'undo') {
      await key('Control+/')
      await writer.waitFor()
      await key('Control+a')
      await page.keyboard.insertText(body)
      assert.equal(await writer.inputValue(), body)
      assert.equal(fs.readFileSync(file, 'utf8'), raw)
    } else if (mode === 'changed' || mode === 'rename') {
      await page.evaluate(() => {
        const native = chrome.webview,
          send = native.postMessage.bind(native)
        native.postMessage = (message) => {
          if (message.op !== 'moveDocuments') return send(message)
          native.postMessage = send
          window.finishMove = () => send(message)
        }
      })
    } else {
      await page.keyboard.down('Control')
      await page.locator('#item1').click()
      await page.keyboard.up('Control')
    }
    await drag()
    if (mode === 'rename') {
      await page.waitForFunction(() => !!window.finishMove)
      await page.locator('#item0').press('F2')
      await page.locator('.treeRow input').fill('春日')
      await key('Enter')
      await page.evaluate(() => window.finishMove())
      const renamed = path.join(target, '春日.md')
      await page.waitForFunction(
        (file) =>
          document.querySelector('#item0')?.title === file || document.body.innerText.includes('重新改名'),
        renamed,
        { timeout: 4000 },
      )
      check(
        'F2 immediately after a drop renames the file in the new folder',
        fs.existsSync(renamed) &&
          fs.readFileSync(renamed, 'utf8') === raw &&
          !fs.existsSync(file) &&
          !fs.existsSync(dest),
      )
    } else if (mode === 'changed') {
      await page.waitForFunction(() => !!window.finishMove)
      const frames = await page.evaluate(async () => {
        const rows = []
        for (let i = 0; i < 6; i++) {
          await new Promise(requestAnimationFrame)
          const y = (id) => document.querySelector(id).getBoundingClientRect().top
          rows.push(Math.round(y('#item0') - y('#archive')))
        }
        return rows
      })
      console.log('position below target during a slow move (px)', frames)
      check(
        'the dropped row stays under its new parent during disk work',
        frames.every((y) => y > 0),
      )
      await page.locator('#item0').press('F2')
      await page.locator('.treeRow input').fill('未提交的改名')
      await key('Enter')
      await rewriteSample(file, body)
      await page.evaluate(() => window.finishMove())
      await page.waitForFunction(
        (dest) =>
          document.querySelector('[aria-current=page].treeRow')?.title === dest ||
          document.body.innerText.includes('重新移动'),
        dest,
        { timeout: 3300 },
      )
      check(
        'a new on-disk version cancels the move and leaves no pictures',
        fs.existsSync(file) &&
          fs.readFileSync(file, 'utf8') === body &&
          !fs.existsSync(dest) &&
          !fs.existsSync(copy),
      )
      check(
        'failed move restores the original row',
        await page.evaluate(
          () =>
            document.querySelector('#item0').getBoundingClientRect().top <
            document.querySelector('#archive').getBoundingClientRect().top,
        ),
      )
      await delay(300)
      check(
        'cancelled move does not rename the original',
        fs.existsSync(file) && !fs.existsSync(path.join(home, '未提交的改名.md')),
      )
    } else {
      await page.waitForFunction((dest) => document.querySelector('#item0')?.title === dest, dest, {
        timeout: 4200,
      })
      if (mode === 'undo') {
        check(
          'a deletion still waiting for autosave does not leak a photo',
          fs.readFileSync(dest, 'utf8') === body && !fs.existsSync(copy),
        )
        await writer.focus()
        await key('Control+z')
        assert.equal(await writer.inputValue(), raw)
        await key('Control+s')
        await page.waitForSelector('.filename[data-save-state=saved]')
        check(
          'undo restores the photo in the new directory on save',
          fs.readFileSync(dest, 'utf8') === raw && fs.readFileSync(copy).equals(png),
        )
        await key('Control+/')
        await page.waitForFunction(
          (p) =>
            document.querySelector('.photo')?.dataset.path === p &&
            document.querySelector('.photo img')?.naturalWidth,
          copy,
        )
      } else {
        check(
          'two documents sharing a photo can move together',
          fs.existsSync(path.join(target, '行程.md')) && fs.readFileSync(copy).equals(png),
        )
      }
    }
    assert(fs.readFileSync(asset).equals(png))
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
assert.deepEqual(failed, [])
