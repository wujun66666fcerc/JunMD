import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

for (const mode of ['cancel', 'fail', 'same']) {
  const dir = fs.mkdtempSync(path.join(root, 'copy-policy-'))
  const src = path.join(dir, '原件.md'),
    dest = path.join(dir, '副本.md')
  fs.writeFileSync(src, '原件')
  const profile = path.basename(dir) + '/profile'
  const { page, quit, errors, delay, shot } = await launch([src], profile)
  const key = (k) => page.keyboard.press(k)
  const writer = page.locator('.writer')
  try {
    await page.waitForSelector('.paper.read')
    await key('Control+/')
    await writer.waitFor()
    await key('Control+End')
    await page.keyboard.insertText('新增')
    await page.evaluate(
      ([mode, dest]) => {
        const native = chrome.webview,
          send = native.postMessage.bind(native)
        native.postMessage = (m) => {
          if (m.op === 'destination') {
            window.next = () =>
              native.dispatchEvent(
                new MessageEvent('message', {
                  data: { id: m.id, result: mode === 'cancel' ? null : { path: dest, hash: '' } },
                }),
              )
            return
          }
          if (mode === 'fail' && m.op === 'save' && m.path === dest) {
            native.dispatchEvent(
              new MessageEvent('message', { data: { id: m.id, error: '目标目录暂不可用' } }),
            )
            return
          }
          send(m)
        }
      },
      [mode, mode === 'same' ? src : dest],
    )
    await key('Control+Shift+s')
    await page.waitForFunction(() => !!window.next)
    await key('Control+End')
    await page.keyboard.insertText('草稿')
    await page.evaluate(() => window.next())
    if (mode !== 'cancel') await page.getByRole('button', { name: '重新另存' }).waitFor()
    await delay(2750)
    const text = fs.readFileSync(src, 'utf8')
    const open = await page.getByRole('button', { name: '重新另存' }).isVisible()
    console.log(mode, 'disk length', text.length, 'retry shown', open)
    assert.equal(text, mode === 'cancel' ? '原件新增草稿' : '原件')
    assert.equal(open, mode !== 'cancel')
    assert.equal(await writer.inputValue(), '原件新增草稿')
    assert(!fs.existsSync(dest))
    if (mode === 'same') {
      await key('Control+s')
      await page.waitForSelector('.filename[data-save-state=saved]')
      assert.equal(fs.readFileSync(src, 'utf8'), '原件新增草稿')
      assert.equal(await page.locator('.problem').isVisible(), false)
    }
    if (mode === 'fail') {
      await key('Control+End')
      await page.keyboard.insertText('继续')
      await key('Control+/')
      await page.waitForSelector('.paper.read')
      await page.getByRole('button', { name: '保存原稿', exact: true }).waitFor()
      await delay(850)
      if (process.argv.includes('--shots')) await shot('copy-failed')
      assert.equal(fs.readFileSync(src, 'utf8'), '原件')
      const workspace = JSON.parse(fs.readFileSync(path.join(root, profile, 'workspace.json'), 'utf8'))
      const draft = Object.values(workspace.unsaved)[0]
      assert.equal(draft.text, '原件新增草稿继续')
      assert.equal(draft.pendingCopy, true)
    }
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
  if (mode === 'fail') {
    const app = await launch([], profile)
    try {
      await app.page.getByRole('button', { name: '恢复编辑' }).click()
      await app.page.getByRole('button', { name: '重新另存' }).waitFor()
      await app.page.keyboard.press('Control+/')
      await app.page.waitForSelector('.writer')
      assert.equal(await app.page.locator('.writer').inputValue(), '原件新增草稿继续')
      assert.equal(fs.readFileSync(src, 'utf8'), '原件')
      await app.page.getByRole('button', { name: '保存原稿', exact: true }).click()
      await app.page.waitForSelector('.filename[data-save-state=saved]')
      await app.page.locator('.problem').waitFor({ state: 'hidden' })
      assert.equal(fs.readFileSync(src, 'utf8'), '原件新增草稿继续')
      assert.deepEqual(app.errors, [])
      console.log('PASS failed copy remains a draft across mode changes and recovery until explicit save')
    } finally {
      await app.quit()
    }
  }
}
