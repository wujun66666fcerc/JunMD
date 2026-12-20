import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'linked-home-'))
const profile = path.basename(dir) + '/data'
const state = path.join(dir, 'data/workspace.json')
const file = (name, text) => {
  const p = path.join(dir, name)
  fs.writeFileSync(p, text)
  return p
}
const source = file(
  '索引.md',
  '# 阅读索引\n\n[阅读手册](<章节/资料 %231.MD#下篇>) · [延迟](慢.md) · [失效](不存在.md)\n\n[已分类](已有.md) · [[指南|新指南]] · [图片同名](<图.png%23说明.md>)',
)
fs.mkdirSync(path.join(dir, '章节'))
const original = '\ufeff# 使用手册\r\n\r\n## 下篇\r\n\r\n目标正文。\r\n'
const target = file('章节/资料 #1.MD', original)
const archived = file('已有.md', '# 保留分类')
const slow = file('慢.md', '# 仅用于取消跳转')
const guide = file('章节/指南.md', '# 从子目录找到的指南')
const special = file('图.png#说明.md', '# 文档而非图片')
const read = () => JSON.parse(fs.readFileSync(state))
let app = await launch([archived, source], profile)
let page = app.page
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const visit = async (name) => page.locator('.paper a').filter({ hasText: name }).click()
const heading = (name) => page.locator('.paper h1').filter({ hasText: name }).waitFor()
const leaves = () => page.locator('.treeRow.leaf').evaluateAll((rows) => rows.map((row) => row.title))
const selection = () =>
  page.locator('.treeRow[aria-selected=true]').evaluateAll((rows) => rows.map((row) => row.title))
const restart = async (prepare) => {
  await app.delay(650)
  assert.deepEqual(app.errors, [])
  await app.quit()
  if (prepare) {
    const s = read()
    prepare(s)
    fs.writeFileSync(state, JSON.stringify(s))
  }
  app = await launch([], profile)
  page = app.page
  await page.locator('.paper.read').waitFor()
}
try {
  await heading('阅读索引')
  await visit('失效')
  await button('取消').click()
  assert.deepEqual(await leaves(), [archived, source])
  await page.evaluate((file) => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'read' || msg.path !== file) return send(msg)
      chrome.webview.postMessage = send
      window.finishRead = () => {
        chrome.webview.addEventListener('message', ({ data }) => {
          if (data.id === msg.id) window.finished = true
        })
        send(msg)
      }
    }
  }, slow)
  await visit('延迟')
  await page.waitForFunction(() => !!window.finishRead)
  await page.locator('.treeRow.leaf').last().click()
  await page.evaluate(() => window.finishRead())
  await page.waitForFunction(() => window.finished)
  await heading('阅读索引')
  assert.deepEqual(await leaves(), [archived, source])
  const before = performance.now()
  await visit('阅读手册')
  await heading('使用手册')
  assert.deepEqual(await leaves(), [target, archived, source], '内链打开的文档应出现在 Home 顶部')
  assert.deepEqual(await selection(), [target])
  console.log(
    'PASS cancelled, superseded and ordinary file links, click through tree selection ms',
    Math.round(performance.now() - before),
  )
  await app.shot('linked-home')
  await restart((s) => {
    const home = s.tree[0]
    const [, moved, origin] = home.children
    assert.equal(s.records[home.children[0].doc].path, target)
    // Re-create a pre-fix session with a linked active file absent from an existing Home.
    home.children = [origin]
    s.tree.push({ id: 'archive', name: '归档', fold: true, children: [moved] })
    s.records.stale = {
      id: 'stale',
      name: '指南.md',
      path: path.join(dir, '旧目录/指南.md'),
      notes: [],
      tags: ['保留的标签'],
      assets: [],
    }
  })
  await heading('使用手册')
  assert.deepEqual(await leaves(), [target, source])
  assert.deepEqual(await selection(), [target])
  await button('后退').click()
  await heading('阅读索引')
  await visit('已分类')
  await heading('保留分类')
  assert.deepEqual(await leaves(), [target, source, archived])
  assert.deepEqual(await selection(), [archived])
  await button('后退').click()
  await heading('阅读索引')
  await page.locator('#archive').click()
  assert.deepEqual(await leaves(), [target, source])
  await page.keyboard.press('F11')
  await page.keyboard.press('F11')
  assert.deepEqual(await leaves(), [target, source], '未切换文档时保留手动折叠')
  await page.keyboard.press('F11')
  await visit('已分类')
  await heading('保留分类')
  await page.keyboard.press('Escape')
  await page.locator('.tree').waitFor()
  assert.deepEqual(await selection(), [archived], '退出专注阅读后定位跳转到的分类文档')
  await button('后退').click()
  await heading('阅读索引')
  await page.keyboard.press('Control+b')
  await visit('阅读手册')
  await heading('使用手册')
  assert.equal(await page.locator('.tree').count(), 0)
  await page.keyboard.press('Control+b')
  assert.deepEqual(await selection(), [target])
  await page.locator('.treeRow.leaf').first().click({ button: 'right' })
  await button('从文档库移除').click()
  await button('移除').click()
  await restart()
  await heading('使用手册')
  assert.deepEqual(await leaves(), [source, archived])
  await button('后退').click()
  await heading('阅读索引')
  await button('前进').click()
  await heading('使用手册')
  assert.deepEqual(await leaves(), [source, archived], '历史回放不应撤销移除')
  await button('后退').click()
  await visit('阅读手册')
  await heading('使用手册')
  assert.deepEqual(await leaves(), [target, source, archived])
  await restart()
  assert.deepEqual(await selection(), [target])
  assert.deepEqual(await leaves(), [target, source, archived])
  assert.equal(fs.readFileSync(target, 'utf8'), original)
  await button('后退').click()
  await heading('阅读索引')
  await visit('新指南')
  await heading('从子目录找到的指南')
  assert.deepEqual(await selection(), [guide])
  await button('后退').click()
  await heading('阅读索引')
  await page.keyboard.press('Control+b')
  await visit('图片同名')
  await heading('文档而非图片')
  assert.equal(await page.locator('.tree').count(), 0)
  await page.keyboard.press('Control+b')
  assert.deepEqual(await selection(), [special])
  assert.deepEqual(await leaves(), [special, guide, target, source, archived])
  await app.delay(600)
  assert.deepEqual(read().records.stale.tags, ['保留的标签'])
  assert.deepEqual(app.errors, [])
  console.log(
    'PASS resumed session, folded category, hidden library, removal, history, explicit reopen and byte preservation',
  )
} finally {
  await app.quit()
}
