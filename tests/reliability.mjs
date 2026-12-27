import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'reliability-'))
const file = path.join(dir, '周末.md')
const profile = path.basename(dir) + '/data'
fs.writeFileSync(file, '湖边')
const app = await launch([file], profile)
const { page, quit, errors } = app
const key = (k) => page.keyboard.press(k)
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const body = () => page.locator('.paper').innerText()
const disk = () => fs.readFileSync(file, 'utf8')
const row = page.locator('.treeRow').filter({ hasText: '周末.md' })
const saved = () => page.waitForSelector('[data-save-state="saved"]')
try {
  await page.locator('.paper p').dblclick()
  await page.waitForSelector('.live')
  await key('End')
  // Queue two more manual requests while the first write has not reached disk yet.
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    window.writes = []
    chrome.webview.postMessage = (x) => {
      if (x.op === 'save') {
        window.writes.push(x.text)
        if (window.writes.length === 1) {
          window.releaseSave = () => send(x)
          return
        }
      }
      send(x)
    }
  })
  await page.keyboard.insertText('看鸟')
  await key('Control+s')
  await page.keyboard.insertText('。')
  await key('Control+s')
  await key('Control+s')
  await page.evaluate(() => window.releaseSave())
  await saved()
  assert.deepEqual(await page.evaluate(() => window.writes), ['湖边看鸟', '湖边看鸟。'])
  assert.equal(disk(), '湖边看鸟。')
  assert.equal(await page.locator('.problem').count(), 0)
  console.log('PASS concurrent save requests use one writer and the latest disk hash')

  await key('Control+w')
  await page.waitForSelector('.welcome')
  fs.writeFileSync(file, '已在外部更新')
  await row.click()
  await page.waitForSelector('.paper p')
  assert.equal(await body(), '已在外部更新')
  fs.writeFileSync(file, '从资源管理器再次打开')
  await page.evaluate(
    (file) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [file] } })),
    file,
  )
  await page.getByText('从资源管理器再次打开', { exact: true }).waitFor()
  assert.equal(await row.count(), 1)
  console.log('PASS closed view and explicitly reopened document see external edits without duplicate rows')

  const paths = Array.from({ length: 65 }, (_, i) => {
    const f = path.join(dir, '新文档' + i + '.md')
    fs.writeFileSync(f, '# 标题' + i + '\n\n' + '这里是内容\n\n'.repeat(50))
    return f
  })
  const batch = await page.evaluate(async (paths) => {
    const start = performance.now()
    const send = chrome.webview.postMessage.bind(chrome.webview)
    let reads = 0
    const titles = []
    chrome.webview.postMessage = (x) => {
      if (x.op === 'read') reads++
      send(x)
    }
    const watcher = new MutationObserver(() => {
      const title = document.querySelector('.paper h1')?.textContent
      if (title && titles.at(-1) !== title) titles.push(title)
    })
    watcher.observe(document.querySelector('.work'), { childList: true, subtree: true })
    chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: paths } }))
    while (titles.at(-1) !== '标题64' && performance.now() - start < 6000)
      await new Promise(requestAnimationFrame)
    document.querySelector('.paper').getBoundingClientRect()
    watcher.disconnect()
    chrome.webview.postMessage = send
    return { ms: Math.round(performance.now() - start), titles, reads }
  }, paths)
  assert.equal(batch.reads, 1)
  assert.deepEqual(batch.titles, ['标题64'])
  assert.equal(await page.locator('.treeRow:not(.db)').count(), 66)
  await key('Alt+ArrowLeft')
  await page.locator('.paper h1').filter({ hasText: '标题63' }).waitFor()
  await key('Alt+ArrowRight')
  await page.locator('.paper h1').filter({ hasText: '标题64' }).waitFor()
  console.log(
    'PASS 65 files enrolled, one read and one displayed document, navigation retained',
    JSON.stringify(batch),
  )

  await row.click()
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.live')
  await key('End')
  await page.keyboard.insertText('未保存的修改')
  fs.writeFileSync(file, '其他应用的内容')
  await key('Control+s')
  const compare = async (text) => {
    await button('对比版本').click()
    await page.waitForFunction(
      (text) => document.querySelector('.compare [aria-label="磁盘版本"]')?.textContent === text,
      text,
    )
  }
  const adopt = async () => {
    await button('采用磁盘版本').click()
    await button('确定').click()
  }
  await compare('其他应用的内容')
  fs.unlinkSync(file)
  await adopt()
  await page.locator('.toast').filter({ hasText: '周末.md' }).waitFor()
  const retained = '从资源管理器再次打开未保存的修改'
  assert.equal(await body(), retained)
  await button('对比版本').click()
  assert(await button('采用磁盘版本').isDisabled())
  await button('保留编辑').click()
  fs.writeFileSync(file, '第一版')
  await compare('第一版')
  fs.writeFileSync(file, '第二版')
  await adopt()
  await page.getByText('版本已变化，请重新对比后再选择').waitFor()
  assert.equal(await body(), retained)
  await compare('第二版')
  await adopt()
  await saved()
  assert.equal(await body(), '第二版')
  await page.locator('.paper p').click()
  await key('Control+z')
  assert.equal(await body(), retained)
  assert.equal(disk(), '第二版')
  assert.deepEqual(errors, [])
  console.log('PASS missing and changed comparison sources retain edits, verified adoption supports undo')
} finally {
  await quit()
}

for (const damaged of [
  '',
  'null',
  '{',
  '{"version":1,"tree":null}',
  '{"version":1,"tree":[{"id":"junmd-home","children":null}]}',
  '{"version":1,"layout":{"pane":null}}',
  '{"version":1,"records":{"a":null}}',
  '{"version":1,"unsaved":{"a":{"text":42}}}',
  '{"version":1,"unsaved":{"a":{"text":"草稿","eol":"x"}}}',
  '{"version":1,"unsaved":{"a":{"text":"草稿","endings":["xx"]}}}',
]) {
  const folder = fs.mkdtempSync(path.join(root, 'backup-'))
  const primary = path.join(folder, 'workspace.json')
  const backup = JSON.stringify({
    version: 1,
    started: true,
    tree: [
      { id: 'junmd-home', name: 'Home', children: [] },
      { id: 'books', name: '保留的库', children: [] },
    ],
  })
  fs.writeFileSync(primary, damaged)
  fs.writeFileSync(primary + '.bak', backup)
  const restored = await launch([], path.basename(folder))
  try {
    await restored.page.locator('#books').waitFor()
    await restored.page.getByText(/已从备份恢复/).waitFor()
    await restored.page.locator('#books').click()
    await restored.delay(700)
    assert.equal(JSON.parse(fs.readFileSync(primary, 'utf8')).tree[1].name, '保留的库')
    assert.equal(fs.readFileSync(primary + '.bak', 'utf8'), backup)
    const copy = fs.readdirSync(folder).find((name) => name.startsWith('workspace.json.damaged-'))
    assert.equal(fs.readFileSync(path.join(folder, copy), 'utf8'), damaged)
  } finally {
    await restored.quit()
  }
}
console.log('PASS malformed workspace and draft variants recover from backup and preserve both originals')

const future = fs.mkdtempSync(path.join(root, 'future-'))
const newer = path.join(future, 'workspace.json')
const payload = '{"version":2,"tree":null}'
fs.writeFileSync(newer, payload)
fs.writeFileSync(newer + '.bak', '{"version":1}')
const unsupported = await launch([], path.basename(future))
try {
  await unsupported.page.getByText(/工作区版本不兼容/).waitFor()
  assert.equal(fs.readFileSync(newer, 'utf8'), payload)
  assert.equal(fs.readFileSync(newer + '.bak', 'utf8'), '{"version":1}')
  console.log('PASS unsupported future workspace and backup left intact')
} finally {
  await unsupported.quit()
}
