import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'update-center-'))
const doc = path.join(dir, '更新 样稿.md')
fs.writeFileSync(doc, '原文')
const local = path.join(dir, '另一个原件.md'),
  saved = '保留原件',
  draft = '只查看，未编辑'
fs.writeFileSync(local, saved)
const info = path.join(dir, 'data', 'workspace.json')
fs.mkdirSync(path.dirname(info))
fs.writeFileSync(
  info,
  JSON.stringify({
    version: 1,
    started: true,
    records: { local: { id: 'local', path: local, name: path.basename(local) } },
    unsaved: {
      local: {
        text: draft,
        encoding: 'utf-8',
        eol: '\n',
        hash: createHash('sha256').update(saved).digest('hex').toUpperCase(),
      },
    },
  }),
)
const { page, quit, delay, shot, errors } = await launch([doc], path.basename(dir) + '/data')
const button = (name) => page.getByRole('button', { name, exact: true }).first()
try {
  await button('恢复编辑').click()
  await page.locator('.paper.read p').filter({ hasText: draft }).waitFor()
  await page.keyboard.press('Alt+ArrowLeft')
  await page.locator('.paper.read p').filter({ hasText: '原文' }).waitFor()
  assert.equal(fs.readFileSync(local, 'utf8'), saved)
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.updateCalls = []
    window.nextVersion = '9.8.7'
    chrome.webview.postMessage = (m) => {
      if (!['updates', 'prepareUpdate', 'installUpdate'].includes(m.op)) return send(m)
      window.updateCalls.push(m)
      const reply = (result, error) =>
        chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result, error } }))
      if (m.op === 'updates')
        return reply({
          version: window.nextVersion,
          official: true,
          canInstall: true,
          target: 'https://example.org',
          notes: '改进文件保存与文档恢复。',
        })
      if (m.op === 'prepareUpdate') return reply(true)
      return reply(null, '隔离测试中止安装')
    }
  })
  await button('设置中心').click()
  const tab = page.getByRole('tab', { name: '关于与更新' })
  await tab.click()
  await page.getByText('改进文件保存与文档恢复。').first().waitFor()
  await shot('update-center')
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  const notice = page.locator('.updateNotice')
  await notice.waitFor()
  await shot('update-notice')
  await button('稍后提醒').click()
  await notice.waitFor({ state: 'hidden' })
  await button('设置中心').click()
  await tab.click()
  await button('跳过此版').click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  assert.equal(await notice.count(), 0)
  await page.evaluate(() => (window.nextVersion = '9.8.8'))
  await button('设置中心').click()
  await tab.click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await notice.waitFor()
  await page.keyboard.press('Control+/')
  const writer = page.locator('.writer')
  await writer.waitFor()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('保留')
  await notice.getByRole('button', { name: '立即更新' }).click()
  await page.getByText('隔离测试中止安装', { exact: true }).first().waitFor()
  assert.equal(fs.readFileSync(doc, 'utf8'), '原文保留')
  assert.equal(fs.readFileSync(local, 'utf8'), saved)
  assert.equal(JSON.parse(fs.readFileSync(info, 'utf8')).unsaved.local.text, draft)
  // A scheduled startup check can land just after the failed install.
  // Trigger the same background check via reconnect to cover that timing.
  const calls = await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    return window.updateCalls
  })
  const start = calls.findIndex((c) => c.op === 'prepareUpdate')
  assert.ok(start >= 0)
  assert.deepEqual(
    calls.slice(start, start + 2).map((c) => [c.op, c.version]),
    [
      ['prepareUpdate', '9.8.8'],
      ['installUpdate', '9.8.8'],
    ],
  )
  assert.equal(calls.filter((c) => c.op !== 'updates').length, 2)
  assert.equal(calls.at(-1).op, 'updates')
  assert.ok(calls.filter((c) => c.op === 'updates').every((c) => !c.feed && !c.local))
  await button('返回文档').click()
  await writer.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('待保存')
  fs.writeFileSync(doc, '外部版本')
  await notice.getByRole('button', { name: '立即更新' }).click()
  await page.getByRole('alert').filter({ hasText: '外部版本' }).waitFor()
  assert.equal(fs.readFileSync(doc, 'utf8'), '外部版本')
  assert.equal(await writer.inputValue(), '原文保留待保存')
  assert.equal(
    await page.evaluate(() => window.updateCalls.filter((c) => c.op === 'installUpdate').length),
    1,
  )
  const state = JSON.parse(fs.readFileSync(info, 'utf8'))
  assert.equal(state.unsaved[state.layout.pane.doc].text, '原文保留待保存')
  assert.equal(state.unsaved.local.text, draft)
  assert.equal(fs.readFileSync(local, 'utf8'), saved)
  await delay(100)
  assert.deepEqual(errors, [])
  console.log(
    'PASS default official updates, notes, reminders, skipping, pre-install flush and failure recovery',
  )
} finally {
  await quit()
}
