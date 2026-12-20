import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'recovery-intent-'))
const profile = path.basename(dir) + '/data',
  file = path.join(dir, '中断.md')
const saved = '甲乙',
  earlier = '甲乙多写'
fs.writeFileSync(file, saved)
const first = await launch([file], profile)
try {
  await first.page.waitForSelector('.read')
  await first.page.keyboard.press('Control+/')
  await first.page.waitForSelector('.writer')
  await first.page.evaluate(() => {
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op === 'save') window.publish = () => post(m)
      else post(m)
    }
  })
  await first.page.keyboard.press('Control+End')
  await first.page.keyboard.insertText('多写')
  await first.page.keyboard.press('Control+s')
  await first.page.waitForFunction(() => !!window.publish)
  await first.page.keyboard.press('Control+z')
  await first.delay(700)
  await first.page.evaluate(() => window.publish())
  await first.page.waitForSelector('.filename[data-save-state="unsaved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), earlier)
} finally {
  await first.quit(true)
}
const { page, quit, delay } = await launch([], profile)
try {
  const dialog = page.getByRole('dialog', { name: '发现未保存的草稿' })
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await delay(100)
  if (!(await dialog.isVisible())) {
    await page.keyboard.press('Control+/')
    await page.waitForSelector('.writer')
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('继续')
    await page.keyboard.press('Control+s')
    await delay(750)
    const state = JSON.parse(fs.readFileSync(path.join(root, profile, 'workspace.json'), 'utf8'))
    console.log('dismissal then save', fs.readFileSync(file, 'utf8'), Object.keys(state.unsaved).length)
    assert.fail('Escape allowed a later save to supersede an unresolved draft')
  }
  await dialog.getByText('恢复编辑').click()
  await page.waitForSelector('.filename[data-save-state="unsaved"]')
  assert.equal(await page.locator('.paper p').first().innerText(), saved)
  await page.keyboard.press('Control+s')
  await delay(300)
  assert.equal(fs.readFileSync(file, 'utf8'), earlier)
  await page.waitForSelector('.problem')
  console.log('PASS undo during save recovered after interruption, conflict preserved')
} finally {
  await quit()
}
