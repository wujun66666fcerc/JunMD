import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
const dir = fs.mkdtempSync(path.join(root, 'menus-'))
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
const names = ['沿湖骑行路线', '周末手记', '装备清单', '已移走的文档']
const records = {}
const rows = names.map((title, i) => {
  const id = 'doc' + i,
    name = title + '.md',
    file = path.join(dir, name)
  if (i !== 3)
    fs.writeFileSync(
      file,
      [
        '# ' + title,
        '清晨的湖面还起着雾。沿东岸的绿道往北走，过了木桥，第一段路便到了尽头。',
        '## 行程安排',
        '| 路段 | 预计时间 | 停留点 |\n| --- | --- | --- |\n| 湖滨公园 → 木桥 | 25 分钟 | 观景台 |\n| 木桥 → 北岸 | 40 分钟 | 林间书店 |\n| 北岸 → 老码头 | 30 分钟 | 芦苇滩 |',
        '## 出发之前',
        '- 检查胎压和车灯，带上补胎工具。\n- 备好饮水和简单的路餐。\n- 查看沿途天气，选择合适的返程时间。',
        '## 途中记录',
        '林间的小路弯弯曲曲，每转过一个弯，湖水就换一种颜色。',
      ].join('\n\n'),
    )
  records[id] = { id, name, path: file, notes: [], assets: [], tags: i === 0 ? ['周末'] : [] }
  return { id: 'file' + i, name: '', doc: id, children: [] }
})
const tree = [
  {
    id: 'junmd-home',
    name: 'Home',
    children: [{ id: 'trip', name: '旅行计划', children: rows.slice(0, 3) }, rows[3]],
  },
]
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({ version: 1, records, tree, width: 232 }),
)
const { page, delay, quit, errors, shot } = await launch([records.doc0.path], path.relative(root, profile))
const title = page.locator('button.filename'),
  menu = page.locator('.menu')
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const labels = () =>
  menu.locator('button').evaluateAll((rows) => rows.map((row) => row.firstChild.textContent))
const escape = () => page.keyboard.press('Escape')
const saved = [
  '编辑文档标签',
  '在文件资源管理器中打开',
  '变更来源为应用内副本',
  '重命名',
  '复制文件',
  '复制完整路径',
  '查看关联链接',
  '另存为…',
  '导出…',
  '从文档库移除',
  '永久删除原文件…',
  '关闭文档',
]
try {
  await page.setViewportSize({ width: 1250, height: 745 })
  await page.waitForSelector('.paper.read h1')
  await page.locator('#file0').click({ button: 'right' })
  assert.deepEqual(await labels(), saved)
  await escape()
  await page.locator('#file1').click({ button: 'right' })
  assert.deepEqual(await labels(), saved)
  assert(await menu.locator('button').last().isDisabled())
  await menu.getByText('导出…').click()
  await page.waitForSelector('.exportChoices')
  assert((await page.getByRole('dialog').innerText()).includes('周末手记'))
  // Change only the destination picker. Open the result and check that
  // a background export uses a fresh read and never switches panes.
  await page.evaluate((dir) => {
    let target = 0
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (msg) => {
      if (msg.op !== 'exportDestination') return send(msg)
      const result = { path: dir + '/library-' + ++target + '.html', hash: '' }
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: msg.id, result } }))
    }
  }, dir)
  for (const attempt of [1, 2]) {
    if (attempt === 2) {
      fs.appendFileSync(records.doc1.path, '\n\n沿岸景色已经更新')
      await page.locator('#file1').click({ button: 'right' })
      await menu.getByText('导出…').click()
    }
    await page.locator('[data-format=html]').click()
    await page.locator('.exportChoices').waitFor({ state: 'detached' })
    const html = fs.readFileSync(path.join(dir, 'library-' + attempt + '.html'), 'utf8')
    assert(html.includes(names[1]) && !html.includes(names[0]))
    assert.equal(html.includes('沿岸景色已经更新'), attempt === 2)
  }
  assert.equal(await page.locator('.paper.read h1').innerText(), names[0])
  await title.click()
  await menu.getByText('永久删除原文件…').click()
  await page.getByRole('dialog').getByText('取消', { exact: true }).click()
  assert(fs.existsSync(records.doc0.path))
  await title.click()
  assert.deepEqual(await labels(), saved)
  await page.mouse.move(980, 90)
  await page.locator('.scroll').evaluate((el) => el.dispatchEvent(new Event('scroll')))
  assert.deepEqual(await labels(), saved)
  await page.locator('.scroll').evaluate((el) => {
    el.scrollTop = 65
  })
  await menu.waitFor({ state: 'detached' })
  await page.locator('.scroll').evaluate((el) => {
    el.scrollTop = 0
  })
  await title.click()
  await shot('file-menu')
  await title.click()
  assert.equal(await menu.count(), 0)
  for (const el of [title, button('打开与新建'), button('搜索'), page.locator('#trip .hover')]) {
    if (await el.evaluate((el) => el.closest('.treeRow') !== null)) await page.locator('#trip').hover()
    await el.click()
    await menu.waitFor()
    assert.equal(await el.getAttribute('aria-expanded'), 'true')
    const box = await el.boundingBox(),
      popup = await menu.boundingBox()
    assert(popup.y >= box.y + box.height || popup.y + popup.height <= box.y)
    await el.click()
    assert.equal(await menu.count(), 0)
    assert.equal(await el.getAttribute('aria-expanded'), 'false')
  }
  await title.focus()
  await page.keyboard.press('Enter')
  assert.equal(await menu.locator('button:focus').innerText(), saved[0])
  await escape()
  assert(await title.evaluate((el) => el === document.activeElement))
  console.log('PASS saved menu, four anchored triggers, repeat click dismissal, keyboard focus')
  await page.locator('#trip').click()
  assert.equal(await page.locator('#file0').count(), 0)
  await title.click()
  assert.deepEqual(await labels(), saved)
  await menu.getByText('重命名').click()
  await page.getByRole('dialog').locator('input').fill('更名后')
  await escape()
  assert(fs.existsSync(records.doc0.path))
  await title.click()
  await menu.getByText('重命名').click()
  await page.getByRole('dialog').locator('input').fill('沿湖新路线')
  await page.keyboard.press('Enter')
  await title.filter({ hasText: '沿湖新路线.md' }).waitFor()
  assert(!fs.existsSync(records.doc0.path))
  records.doc0.name = '沿湖新路线.md'
  records.doc0.path = path.join(dir, records.doc0.name)
  assert(fs.existsSync(records.doc0.path))
  await page.keyboard.press('Control+b')
  await button('文档库').click()
  await page.waitForSelector('#file0[aria-selected=true]')
  await button('左右分栏').click()
  const splitMenu = page.locator('.active [aria-label="分区菜单"]')
  await splitMenu.click()
  assert.deepEqual(await labels(), [...saved.slice(0, -1), '关闭此分区'])
  await escape()
  await page.locator('#file1').click()
  await page.waitForFunction(() => document.querySelector('.active h1')?.textContent === '周末手记')
  await page.locator('#trip').click()
  await page.locator('.pane:not(.active) .paneTab').click()
  await page.waitForSelector('#file0[aria-selected=true]')
  await page.locator('.pane:not(.active) .closePane').click()
  await title.waitFor()
  console.log('PASS sidebar reopens on current file, manual fold respected, active split follows')
  await page.locator('#file0').click({ button: 'right' })
  await button('从文档库移除').click()
  await button('移除').click()
  await title.click()
  assert.deepEqual(await labels(), ['加入文档库', ...saved.filter((x) => x !== '从文档库移除')])
  await button('加入文档库').click()
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), records.doc0.name)
  assert.equal(await page.locator('.treeRow').filter({ hasText: records.doc0.name }).count(), 1)
  assert.equal(fs.readdirSync(dir).filter((name) => name.endsWith('.md')).length, 3)
  console.log('PASS re-add only an unmanaged file, no duplicate record or disk copy')
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.live')
  await page.keyboard.press('Home')
  await page.keyboard.insertText('湖边。')
  await title.click()
  assert((await labels()).includes('保存'))
  await page.waitForSelector('.filename[data-save-state="saved"]', { timeout: 6000 })
  assert(await menu.locator('button').filter({ hasText: '保存' }).first().isDisabled())
  await escape()
  await title.click()
  assert.deepEqual(await labels(), saved)
  await escape()
  assert(fs.readFileSync(records.doc0.path, 'utf8').includes('湖边。'))
  await page.keyboard.press('Control+e')
  console.log('PASS dirty save action follows autosave without moving other actions under the mouse')
  await page.locator('#file3').click()
  await page.waitForSelector('.problem')
  await title.click()
  assert.deepEqual(await labels(), ['编辑文档标签', '重新定位', '复制完整路径', '查看关联链接', '从文档库移除', '关闭文档'])
  await escape()
  await page.locator('#file3').click({ button: 'right' })
  assert.deepEqual(await labels(), ['编辑文档标签', '重新定位', '复制完整路径', '查看关联链接', '从文档库移除', '关闭文档'])
  await escape()
  assert.equal(await page.locator('.sourceToggle').count(), 0)
  await page.keyboard.press('Control+e')
  assert.equal(await page.locator('.live').count(), 0)
  await button('全库搜索').click()
  const query = page.locator('.global input')
  await query.fill('沿湖')
  await page.waitForFunction(() =>
    document.querySelector('.global small')?.textContent.includes('1 篇未读取'),
  )
  await page.locator('.filters select[aria-label="标签"]').selectOption('周末')
  await page.locator('.results button').first().click()
  await page.waitForSelector('.paper.read h1')
  assert.equal(await page.locator('.results button').count(), 0)
  await page.keyboard.press('Control+Shift+f')
  assert.equal(await query.inputValue(), '沿湖')
  assert.equal(await page.locator('.filters select[aria-label="标签"]').inputValue(), '周末')
  await page.locator('.results button').first().waitFor()
  await query.fill('没有这个词')
  assert.equal(await page.locator('.results button').count(), 0)
  await escape()
  assert(!fs.existsSync(records.doc3.path))
  console.log('PASS moved file actions, incomplete search notice, retained filters, no stale rows')
  await page.keyboard.press('Control+n')
  await page.waitForSelector('.live')
  await title.click()
  assert.deepEqual(
    await labels(),
    saved.map((label) =>
      label === '变更来源为应用内副本'
        ? '已使用应用内副本'
        : label === '永久删除原文件…'
          ? '永久删除应用内文件…'
          : label,
    ),
  )
  await escape()
  await page.keyboard.press('Control+w')
  await page.waitForSelector('.welcome')
  assert.equal(await title.count(), 0)
  await button('全库搜索').click()
  await page.waitForSelector('.global')
  await escape()
  await button('左右分栏').click()
  assert.equal(await page.locator('.paneTitle [aria-label="分区菜单"]').count(), 0)
  assert.equal(await page.locator('.closePane').count(), 2)
  console.log('PASS new file actions, empty pane without document actions, direct library search')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
