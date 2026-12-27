import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
  // WebView can issue a non-cancelable close on the second Escape even
  // if the first cancel event was successfully prevented.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape')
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

// A hidden draft can be left by “保留恢复草稿”. Selecting the next draft
// must not write the preceding one before the user has seen either text.
const workspace = path.join(root, profile, 'workspace.json')
const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
const visible = state.layout.pane.doc
const hidden = 'hidden'
const other = path.join(dir, '另一篇.md')
fs.writeFileSync(other, saved)
state.records[hidden] = {
  ...state.records[visible],
  id: hidden,
  name: path.basename(other),
  path: other,
}
const draft = (clean, text) => ({
  hash: createHash('sha256').update(clean).digest('hex').toUpperCase(),
  encoding: 'utf-8',
  eol: '\r\n',
  clean,
  text,
})
// A corrupt selection through half an emoji must not become an editable range.
const secondDraft = '🦊第二份草稿'
state.unsaved = {
  [visible]: draft(earlier, '第一份草稿'),
  [hidden]: { ...draft(saved, secondDraft), cursor: { mode: 'edit', at: 0, end: 1 } },
}
fs.writeFileSync(workspace, JSON.stringify(state))
const multi = await launch([], profile)
try {
  const { page, delay } = multi
  const dialog = page.getByRole('dialog', { name: '发现未保存的草稿' })
  await dialog.filter({ hasText: '还有 1 篇待处理' }).waitFor()
  if (process.argv.includes('--shots')) await multi.shot('recovery-queue')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '恢复编辑')
  await dialog.getByText('预览草稿').click()
  await dialog.locator('mark[aria-current="true"]').first().waitFor()
  assert.deepEqual(await dialog.locator('.compare pre').allTextContents(), ['第一份草稿', earlier])
  if (process.argv.includes('--shots')) await multi.shot('recovery-preview')
  await dialog.getByRole('button', { name: '放弃草稿' }).click()
  await dialog.getByRole('button', { name: '确认放弃' }).waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 1)
  await page.keyboard.press('Escape')
  await dialog.getByText('收起预览').waitFor()
  await page.keyboard.press('Escape')
  await dialog.getByText('预览草稿').waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), earlier)
  await page.keyboard.press('Enter')
  await dialog.filter({ hasText: '另一篇.md' }).waitFor()
  await page.evaluate(() => {
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'read') return post(m)
      chrome.webview.postMessage = post
      window.releaseRead = () => post(m)
    }
  })
  await dialog.getByText('恢复编辑').click()
  await page.waitForFunction(() => !!window.releaseRead)
  const locked = await dialog.getByRole('button', { name: '放弃草稿' }).isDisabled()
  if (process.argv.includes('--shots')) await multi.shot('recovery-busy')
  await page.evaluate(() => window.releaseRead())
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.paper.read').filter({ hasText: secondDraft }).waitFor()
  await delay(750)
  assert.equal(fs.readFileSync(file, 'utf8'), earlier, '恢复下一篇时不应把上一篇写回原件')
  assert.equal(fs.readFileSync(other, 'utf8'), saved)
  assert.equal(locked, true, '读取期间不能对同一份草稿作出相反选择')
  const pending = JSON.parse(fs.readFileSync(workspace, 'utf8')).unsaved
  assert.equal(pending[visible]?.text, '第一份草稿')
  assert.equal(pending[hidden]?.text, secondDraft)
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(other, 'utf8'), secondDraft)
  await page.keyboard.press('Alt+ArrowLeft')
  await page.locator('.paper.read').filter({ hasText: '第一份草稿' }).waitFor()
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), '第一份草稿')
  assert.deepEqual(multi.errors, [])
  console.log('PASS consecutive recoveries keep both originals until reviewed and saved')
} finally {
  await multi.quit()
}
