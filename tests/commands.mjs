import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'commands-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '键盘.md')
const doc = '1. 容器\r\n\r\n2. 服务\r\n3. 末项'
fs.writeFileSync(file, doc)
for (const restart of [false, true]) {
  const { page, shot, quit, errors, delay } = await launch([file], profile)
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const key = (k) => page.keyboard.press(k)
  const dialog = page.getByRole('dialog', { name: '设置中心' })
  const select = async (a, b) =>
    page.locator('textarea.writer').evaluate(
      (n, [a, b]) => {
        n.focus()
        n.setSelectionRange(n.value.indexOf(a), n.value.indexOf(b) + b.length)
      },
      [a, b],
    )
  const saved = async () => {
    await page.locator('.paper.read').waitFor()
    await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  }
  try {
    await saved()
    assert.equal(await page.locator('li .mdLine').count(), 1)
    if (!restart) {
      await page.setViewportSize({ width: 1040, height: 740 })
      await btn('设置中心').click()
      await dialog.waitFor()
      await shot('general')
      await page.getByRole('tab', { name: '常规' }).focus()
      await key('ArrowRight')
      await shot('shortcuts')
      await btn('列表').click()
      const indent = btn('设置增加一级缩进快捷键')
      await indent.click()
      await key('Control+s')
      assert.match(await dialog.locator('[role=status]').innerText(), /已用于.*保存/)
      await key('Control+z')
      assert.match(await dialog.locator('[role=status]').innerText(), /不可用/)
      await key('Escape')
      assert(await dialog.isVisible())
      await indent.click()
      await key('Control+j')
      await page.getByRole('tab', { name: '常规' }).click()
      await page.getByRole('tab', { name: '快捷键' }).click()
      assert.equal(await indent.innerText(), 'Ctrl+J')
      await dialog.locator('input').fill('退')
      await btn('全部').click()
      await dialog.locator('input').fill('加粗')
      await btn('设置加粗快捷键').click()
      await key('Control+Shift+b')
      await dialog.locator('input').fill('')
      await page.setViewportSize({ width: 480, height: 520 })
      await shot('keys-small')
      assert(
        await dialog.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.querySelector('.keyRows').scrollWidth <= el.querySelector('.keyRows').clientWidth,
        ),
      )
      await btn('保存快捷键').click()
      await dialog.waitFor({ state: 'hidden' })
      await delay(600)
      assert.equal(fs.readFileSync(file, 'utf8'), doc)
      console.log('PASS settings menu, record, reserved chord, conflict, escape, search, small viewport')
    } else {
      await key('Control+,')
      await page.getByRole('tab', { name: '快捷键' }).click()
      await dialog.waitFor()
      assert.equal(await btn('设置增加一级缩进快捷键').innerText(), 'Ctrl+J')
      await btn('恢复全部默认').click()
      assert.equal(await btn('设置增加一级缩进快捷键').innerText(), 'Ctrl+]')
      await btn('取消').click()
      await key('Control+/')
      await page.locator('textarea.writer').waitFor()
      await select('服务', '末项')
      await key('Control+j')
      assert.equal(await page.locator('textarea.writer').inputValue(), '1. 容器\n\n   1. 服务\n   2. 末项')
      await key('Shift+Tab')
      assert.equal(await page.locator('textarea.writer').inputValue(), doc.replaceAll('\r', ''))
      await select('服务', '服务')
      await key('Control+Shift+b')
      await key('Control+/')
      await saved()
      assert.equal(fs.readFileSync(file, 'utf8'), doc.replace('服务', '**服务**'))
      await key('Control+,')
      await page.getByRole('tab', { name: '快捷键' }).click()
      await btn('恢复全部默认').click()
      await btn('保存快捷键').click()
      await key('Control+,')
      await page.getByRole('tab', { name: '快捷键' }).click()
      assert.equal(await btn('设置增加一级缩进快捷键').innerText(), 'Ctrl+]')
      await key('Escape')
      await dialog.waitFor({ state: 'hidden' })
      console.log(
        'PASS relaunch, actual bindings, source multi-selection round trip, save, restore and cancel',
      )
    }
    assert.deepEqual(errors, [])
  } finally {
    await quit()
  }
}
