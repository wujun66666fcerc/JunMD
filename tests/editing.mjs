import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { requireClipboardBackup } from './qaRuntime.mjs'

requireClipboardBackup(import.meta.url)
const dir = fs.mkdtempSync(path.join(root, 'editing-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '图文排版.md')
const png = new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng()
fs.writeFileSync(path.join(dir, '相同.png'), png)
const picture = '![原始图片|72](<相同.png>)'
const text = [
  '# 测试与验收',
  '请保留这一句。',
  '~~~md\n![勿动](fake.png)\n~~~',
  picture,
  '第二段文字。',
  '插入目标行。',
  '末段文字。',
  '![[相同.png|54]]',
].join('\n\n')
fs.writeFileSync(file, text)
const long = path.join(dir, '连续滚动.md')
const table =
  '| 名称 | 内容 | 结果 |\n|---|---|---|\n' +
  Array.from(
    { length: 18 },
    (_, i) => '| 项目' + i + ' | ' + (i % 2 ? '你好' : '') + ' | ' + (i % 3 ? '✅' : '') + ' |',
  ).join('\n')
fs.writeFileSync(long, '## 表格\n\n' + table + '\n\n## 后续内容\n\n' + '正文段落。\n\n'.repeat(2800))
const app = await launch([file], profile)
const { page, delay, shot } = app
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(280)
}
const writer = page.locator('.writer')
const pic = page.locator('.photo')
const btn = (name) => page.getByRole('button', { name, exact: true }).first()
const source = () => writer.inputValue()
const normalized = () => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
try {
  await page.waitForSelector('.paper.read')
  // Record transport details only. Never log external clipboard text or paths.
  await page.evaluate(() => {
    window.pastes = []
    window.addEventListener(
      'paste',
      (event) => {
        const data = event.clipboardData
        window.pastes.push({ formats: [...data.types], bytes: [...data.files].map((file) => file.size) })
      },
      true,
    )
  })
  assert.equal(await page.locator('.top [aria-label="前进"],.top [aria-label="后退"]').count(), 2)
  assert.equal(await page.locator('.treeRow').first().getAttribute('draggable'), 'false')
  assert.equal(await pic.count(), 2)
  console.log(
    'picture mapping',
    await pic.evaluateAll((ns) => ns.map((n) => [n.dataset.start, n.dataset.end])),
  )
  await key('Control+e')
  await pic.first().click()
  await key('Control+x')
  assert.equal(await pic.count(), 1)
  await page.getByText('末段文字。', { exact: true }).click()
  await key('End')
  await key('Control+v')
  assert.equal(await pic.count(), 2)
  await key('Control+s')
  assert(normalized().includes('末段文字。\n\n' + picture))
  assert.equal(Number(await pic.first().getAttribute('data-start')), normalized().indexOf(picture))
  await key('Control+z')
  assert.equal(await pic.count(), 1)
  await key('Control+z')
  assert.equal(Number(await pic.first().getAttribute('data-start')), text.indexOf(picture))
  // Hover must keep both the draggable centre and the adjacent caret lane free.
  await pic.first().hover()
  const thumbnail = await pic.first().boundingBox()
  const affordance = await page.locator('.objectCopy').boundingBox()
  assert(
    affordance &&
      (affordance.y + affordance.height <= thumbnail.y || affordance.y >= thumbnail.y + thumbnail.height),
  )
  await pic
    .first()
    .dragTo(page.getByText('插入目标行。', { exact: true }), { targetPosition: { x: 1, y: 14 } })
  await key('Control+s')
  const expectedMove = text
    .replace(picture + '\n', '')
    .replace('插入目标行。', () => picture + '插入目标行。')
  assert.equal(normalized(), expectedMove)
  await key('Control+z')
  assert.equal(Number(await pic.first().getAttribute('data-start')), text.indexOf(picture))
  await key('Control+e')
  assert.equal(await page.locator('.paper.read').count(), 1)
  assert.equal(normalized(), text)
  console.log('PASS live image cut/paste/drag, exact undo to original')
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await pic
    .first()
    .dragTo(page.getByText('插入目标行。', { exact: true }), { targetPosition: { x: 1, y: 14 } })
  await writer.waitFor()
  await delay(250)
  const moved = await source()
  assert.equal(moved, expectedMove)
  assert.equal(await pic.count(), 2)
  await shot('editing')
  await key('Control+z')
  assert.equal(await source(), text)
  await key('Control+y')
  assert.equal(await source(), moved)
  console.log('PASS drag exact token, one-step undo/redo, code sample unaffected')
  await key('Control+e')
  await pic.first().click()
  await key('Control+x')
  await page.waitForFunction(() => document.querySelectorAll('.photo').length === 1)
  assert(!(await source()).includes(picture))
  await page.locator('.preview').getByText('末段文字。', { exact: true }).click()
  await key('End')
  await key('Control+v')
  assert.equal(await pic.count(), 2)
  assert((await source()).includes('末段文字。\n\n' + picture))
  assert((await source()).includes('![[相同.png|54]]'))
  await pic.last().click()
  await key('Control+c')
  await page.locator('.preview').getByText('第二段文字。', { exact: true }).click()
  await key('End')
  await key('Control+v')
  assert.equal(await pic.count(), 3)
  assert.equal((await source()).split('![[相同.png|54]]').length, 3)
  await key('Control+s')
  assert.equal(normalized(), await source())
  assert(!fs.existsSync(path.join(dir, 'img')))
  assert.deepEqual(fs.readFileSync(path.join(dir, '相同.png')), png)
  console.log('PASS Ctrl+X/C/V actual clipboard in both modes, dimensions, wiki, original unchanged')
  await key('Control+e')
  const frag = page.locator('.preview p').first()
  await frag.evaluate((n) => {
    const r = document.createRange()
    r.selectNodeContents(n)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(r)
    n.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await btn('荧光笔').waitFor()
  assert((await btn('荧光笔').boundingBox()).x < (await btn('金黄').boundingBox()).x)
  await btn('荧光笔').click()
  await page.locator('mark.highlight').click()
  await page.locator('.bubble textarea').waitFor()
  assert.equal(await page.locator('p.noteFocus').count(), 1)
  assert.equal(await btn('删除心得').count(), 1)
  assert.equal(await btn('删除整条批注').count(), 0)
  await page.locator('.bubble textarea').fill('这里补一条心得。')
  assert.equal(await btn('删除标记').count(), 0)
  await page.locator('.bubble input').fill('重点')
  await btn('完成').click()
  await page.locator('mark.highlight').first().click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), '这里补一条心得。')
  assert.equal(await page.locator('.bubble .tagChip').innerText(), '重点')
  assert.equal(await btn('删除标记').count(), 0)
  assert.equal(await btn('删除心得').count(), 1)
  assert.equal(await btn('删除整条批注').count(), 0)
  await btn('完成').click()
  assert.equal(await page.locator('p.noteFocus').count(), 0)
  console.log('PASS mark toolbar order, contextual shadow and dismissal')
  const cdp = await app.ctx.newCDPSession(page)
  const drop = async (f, x, y) => {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x,
        y,
        data: { items: [], files: [f], dragOperationsMask: 1 },
      })
    await delay(550)
  }
  await page.locator('.treeRow.db').click()
  await key('Control+b')
  await drop(long, 480, 300)
  await page.waitForSelector('table')
  assert.deepEqual(await page.locator('.treeRow').allTextContents(), [
    'Home',
    path.basename(long),
    path.basename(file),
  ])
  const rail = page.locator('.preview .rail>div')
  const r = await rail.boundingBox()
  assert(r.height >= 51.9 && r.width >= 16)
  const sc = page.locator('.preview .scroll')
  const top = () => sc.evaluate((n) => n.scrollTop)
  await page.mouse.move(r.x + 10, r.y + 18)
  await page.mouse.down()
  await page.mouse.move(r.x + 10, r.y + 116, { steps: 10 })
  await delay(150)
  const first = await top()
  await page.mouse.move(r.x - 350, r.y + 260, { steps: 10 })
  await delay(150)
  const second = await top()
  assert(first > 5000 && second > first * 1.8)
  await page.mouse.up()
  console.log('PASS hidden and folded library drop, scroll rail', r.width, r.height, first, second)
  await sc.evaluate((n) => (n.scrollTop = 0))
  await delay(200)
  for (const i of [0, 2, 11, 23, 35, 53]) {
    const target = page.locator('td').nth(i)
    await target.dblclick()
    await writer.waitFor()
    await delay(300)
    const info = await writer.evaluate((el) => {
      const at = el.selectionStart,
        row = el.value.slice(0, at).split('\n')
      const sheet = el.closest('.sourceScroll')
      const range = document.createRange()
      const span = [...document.querySelectorAll('.mirror span')].findLast((n) => +n.dataset.from <= at)
      range.setStart(span.firstChild, at - Number(span.dataset.from))
      range.collapse(true)
      const y = range.getBoundingClientRect().top - sheet.getBoundingClientRect().top
      return [row.length, row.at(-1).split('|').length - 2, y, sheet.clientHeight]
    })
    assert.deepEqual(info.slice(0, 2), [Math.floor(i / 3) + 5, i % 3])
    assert(info[2] >= 0 && info[2] < info[3], JSON.stringify(info))
    const a = await page.locator('.source').boundingBox(),
      b = await page.locator('.preview').boundingBox()
    assert(a.x + a.width <= b.x + 1 && Math.abs(a.y - b.y) < 1)
    if (i === 23) await shot('table')
    await key('Control+e')
  }
  console.log('PASS table cell, exact line and column, blank and emoji, visible caret')
  assert.deepEqual(app.errors, [])
} catch (e) {
  await shot('editing-failed')
  console.error(e)
  console.log(await page.locator('.toast').allTextContents())
  console.log('Paste events', await page.evaluate(() => window.pastes))
  process.exitCode = 1
} finally {
  await app.quit()
}
