import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import { strict as assert } from 'node:assert'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'boundary-'))
const profile = path.join(path.basename(dir), 'data')
const f = (n) => path.join(dir, n)
const a = f('主文档.md'),
  b = f('保留文档.md'),
  c = f('恢复.md')
const exists = fs.existsSync,
  read = (x) => fs.readFileSync(x, 'utf8')
fs.writeFileSync(a, '# 主文档\n\n测试起点')
fs.writeFileSync(b, '# 保留文档')
const original = '# 恢复测试\n\n不会覆盖'
fs.writeFileSync(c, original)
let app, page, delay, shot
async function start(args) {
  app = await launch(args, profile)
  ;({ page, delay, shot } = app)
  await page.waitForSelector('.paper')
}
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(140)
}
const btn = async (label) => {
  await page.getByRole('button', { name: label, exact: true }).first().click()
  await delay(140)
}
const row = (x) =>
  page
    .locator('.treeRow')
    .filter({ hasText: path.basename(x) })
    .first()
const open = async (file) => {
  await page.evaluate(
    (path) =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'files', data: [path] } })),
    file,
  )
  await delay(280)
}
const add = async (file) => {
  await open(file)
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(file))
}
const both = async () => {
  await row(a).click({ modifiers: ['Control'] })
  await row(b).click({ button: 'right' })
}
const check = (x, label) => {
  assert.ok(x, label)
  console.log('PASS', label)
}
try {
  await start([a])
  await add(a)
  await key('Control+e')
  await page.locator('.paper p').first().click()
  await key('End')
  for (const color of ['#aa5500', '#00aaff']) {
    const src = new Resvg(
      '<svg width="160" height="60" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="60" fill="' +
        color +
        '"/></svg>',
    )
      .render()
      .asPng()
      .toString('base64')
    await page.evaluate((src) => {
      const dt = new DataTransfer()
      dt.setData('text/html', '<p>截图说明</p><img src="data:image/png;base64,' + src + '">')
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
      )
    }, src)
    await delay(320)
  }
  await key('Control+s')
  await delay(400)
  const photos = [...read(a).matchAll(/img\/jun-\w+.png/g)].map((x) => x[0])
  check(photos.length === 2 && photos[0] !== photos[1], '02 HTML in order with independent images')
  fs.appendFileSync(b, '\n\n![共同使用](' + photos[0] + ')')
  await add(b)
  await both()
  await btn('永久删除原文件…')
  await page.waitForSelector('dialog button.danger:enabled')
  await btn('取消')
  check(exists(a) && exists(b) && photos.every((pic) => exists(f(pic))), '10 cancel batch deletion')
  await row(a).click({ button: 'right' })
  await btn('从文档库移除')
  await btn('移除')
  check(
    exists(a) &&
      exists(b) &&
      photos.every((pic) => exists(f(pic))) &&
      (await page.locator('.treeRow:not(.db)').count()) === 0,
    '10 remove only',
  )
  await add(a)
  await add(b)
  await row(a).click({ button: 'right' })
  await btn('永久删除原文件…')
  await page.waitForSelector('dialog button.danger:enabled')
  const confirm = page.locator('dialog'),
    toggle = confirm.locator('input').first()
  check(
    !(await toggle.isChecked()) &&
      (await confirm.innerText()).includes(photos[1].split('/')[1]) &&
      !(await confirm.innerText()).includes(photos[0].split('/')[1]),
    '10 only exclusive file offered, opt-in off',
  )
  await toggle.check()
  await shot('deletion')
  await btn('永久删除')
  await page.waitForSelector('dialog', { state: 'detached' })
  await delay(240)
  check(
    !exists(a) && exists(b) && exists(f(photos[0])) && !exists(f(photos[1])),
    '10 delete one original and unique image',
  )
  await open(b)
  check(
    await page
      .locator('.photo img')
      .first()
      .evaluate((i) => i.naturalWidth === 160),
    '10 shared image remains readable',
  )
  await row(b).dblclick()
  await page.locator('.treeRow input').fill('新名称')
  await key('Enter')
  await row('新名称.md').waitFor()
  check(!exists(b) && exists(f('新名称.md')), '05 rename without losing extension')
  await btn('新建数据库')
  await page.locator('.treeRow input').fill('资料')
  await key('Enter')
  await page.locator('.treeRow.db').last().click({ button: 'right' })
  await btn('新建文件夹')
  await page.locator('.treeRow input').fill('研究')
  await key('Enter')
  await row('新名称.md').dragTo(row('研究'))
  await delay(650)
  const state = JSON.parse(read(f('data/workspace.json')))
  check(
    state.tree
      .find((n) => n.name === '资料')
      .children.some((n) => n.name === '研究' && n.children.length === 1) && exists(f('新名称.md')),
    '05 folder drag only changes classification',
  )
  await btn('撤销移动')
  await delay(400)
  check((await page.locator('.treeRow').count()) === 4, '05 undo')
  await open(c)
  await key('Control+e')
  await page.locator('.paper p').first().click()
  await key('End')
  await page.keyboard.insertText('意外恢复内容')
  await delay(650)
  await app.quit(true)
  await start([])
  await btn('恢复编辑')
  await delay(300)
  const recovered = original + '意外恢复内容'
  check(
    (await page.locator('.paper p').first().innerText()) === '不会覆盖意外恢复内容' && read(c) === original,
    '09 recover after process termination',
  )
  await key('Control+s')
  await delay(360)
  check(read(c) === recovered, '09 recovered buffer saved')
  fs.chmodSync(c, 0o444)
  if (await page.locator('.paper.edit').count()) await page.locator('.paper p').first().click()
  else await page.locator('.paper p').first().dblclick()
  await key('End')
  await page.keyboard.insertText('只读保护')
  await key('Control+s')
  await delay(350)
  check((await page.locator('.problem').count()) === 1 && read(c) === recovered, '09 read-only protected')
  fs.chmodSync(c, 0o666)
  await btn('重试')
  await delay(350)
  check(read(c) === recovered + '只读保护', '09 retry')
  await key('F11')
  check(!(await page.locator('.top,.sidebar').count()), '01 focus')
  await key('F11')
  await btn('阅读偏好')
  await btn('深色')
  await shot('dark')
  console.log('DONE', dir)
} catch (e) {
  console.error(e)
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-500))
    await shot('boundary-failure')
  }
  process.exitCode = 1
} finally {
  if (exists(c)) fs.chmodSync(c, 0o666)
  await app?.quit()
}
