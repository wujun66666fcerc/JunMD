import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-selection-'))
const file = path.join(dir, '笔记.md')
const source = '一二三四五六七八\n\n## 起点\n\n返回这里'
const bytes = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(source))
const { page, quit, errors } = await launch([file], path.basename(dir) + '/work')
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frame()
}
const input = page.locator('dialog input')
const writer = page.locator('.writer')
const live = page.locator('.paper.live')
const save = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
}

try {
  page.setDefaultTimeout(3500)
  await page.waitForSelector('.paper.read h2')
  await key('Control+e')
  await key('Control+Home')
  for (const action of ['cancel', 'token']) {
    await live
      .locator('p')
      .first()
      .evaluate((el) => {
        const n = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
        getSelection().setBaseAndExtent(n, 5, n, 1)
        el.closest('.live').dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: 'k',
            code: 'KeyK',
            ctrlKey: true,
          }),
        )
      })
    await input.waitFor()
    if (action === 'cancel') await key('Escape')
    else {
      await key('Enter')
      await save()
      assert(
        fs
          .readFileSync(file)
          .equals(bytes(source.replace('二三四五', '[二三四五](#' + encodeURIComponent('起点') + ')'))),
      )
      await key('Control+z')
    }
    const restored = await live.evaluate((el) => {
      const s = getSelection()
      return [document.activeElement === el, s.toString(), s.anchorOffset > s.focusOffset]
    })
    console.log('same-turn selection', action, restored)
    assert.deepEqual(restored, [true, '二三四五', true], action)
    await save()
    assert(fs.readFileSync(file).equals(bytes(source)))
    await key('Control+Home')
  }
  await key('Control+/')
  for (const mode of ['raw', 'compare']) {
    if (mode === 'compare') {
      await key('Control+/')
      await page.locator('[aria-label="设置中心"]:not(dialog)').first().click()
      await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
      await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
      await key('Control+e')
    }
    await writer.focus()
    for (const cancel of [true, false]) {
      await writer.evaluate((el) => el.setSelectionRange(2, 6, 'backward'))
      await key('Control+k')
      await input.fill('起点')
      if (cancel) await key('Escape')
      else {
        await key('Enter')
        await save()
        assert(
          fs
            .readFileSync(file)
            .equals(bytes(source.replace('三四五六', '[三四五六](#' + encodeURIComponent('起点') + ')'))),
        )
        await key('Control+z')
      }
      const state = await writer.evaluate((el) => [
        document.activeElement === el,
        el.selectionStart,
        el.selectionEnd,
        el.selectionDirection,
      ])
      console.log(mode, cancel ? 'cancel' : 'undo', state)
      assert.deepEqual(state, [true, 2, 6, 'backward'], mode)
      await save()
      assert(fs.readFileSync(file).equals(bytes(source)))
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
