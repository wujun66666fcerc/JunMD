import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'note-edits-'))
const file = path.join(dir, '沿途观察.md')
const profile = path.basename(dir) + '/profile'
const quote = '湖畔散步'
const memo = '清晨人少'
const source = '周末去湖畔散步，带上相机。\n\n沿湖绿道\n\n林间小路\n\n山顶日出'
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(source))
let app = await launch([file], profile)
const { page, delay } = app
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const key = (k) => page.keyboard.press(k)
const insert = (s) => page.keyboard.insertText(s)
const mark = page.locator('.paper p').first().locator('mark')
const selected = async (row, word) => {
  await page
    .locator('.paper p')
    .nth(row)
    .evaluate((p, word) => {
      const n = p.firstChild
      const start = n.data.indexOf(word)
      getSelection().setBaseAndExtent(n, start, n, start + word.length)
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    }, word)
  await page.locator('.annotator').waitFor()
}
async function check(text) {
  await delay(130)
  assert.equal((await mark.allTextContents()).join(''), text)
  if (text) assert.equal(await mark.first().getAttribute('data-note'), id)
}
let id
try {
  await selected(0, quote)
  await btn('写心得').click()
  await page.locator('.bubble textarea').fill(memo)
  await page.locator('.bubble input').fill('路线')
  await btn('完成').click()
  id = await mark.getAttribute('data-note')
  await selected(1, '沿湖绿道')
  await btn('记号笔').click()
  await selected(2, '林间小路')
  await btn('写心得').click()
  await page.locator('.bubble input').fill('路线')
  await btn('完成').click()
  await selected(3, '山顶日出')
  await btn('写心得').click()
  await page.locator('.bubble textarea').fill('清晨出发')
  await btn('完成').click()
  const drawer = page.locator('.notelist')
  const rows = drawer.locator(':scope > button')
  const query = drawer.getByLabel('搜索本篇笔记')
  await btn('私人笔记').click()
  assert.equal(await rows.count(), 4)
  assert.equal(await drawer.locator('.noteTypes button').count(), 4)
  await key('Escape')
  await mark.click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), memo)
  await key('Escape')
  await mark.dblclick()
  await page.waitForSelector('.paper[contenteditable=true]:focus', { timeout: 2500 })
  assert.equal(await page.locator('.bubble').count(), 0)
  assert.equal(
    await mark.evaluate((el) => getSelection().anchorNode === el.firstChild && getSelection().anchorOffset),
    2,
  )
  const start = performance.now()
  await insert('慢慢')
  await mark.filter({ hasText: '湖畔慢慢散步' }).waitFor()
  console.log('insert to visible updated mark (ms)', Math.round(performance.now() - start))
  await check('湖畔慢慢散步')
  await key('Backspace')
  await check('湖畔慢散步')
  await key('ArrowRight')
  await key('ArrowRight')
  await insert('看花')
  const updated = '湖畔慢散步看花'
  await check(updated)
  await key('Control+z')
  await check('湖畔慢散步')
  await key('Control+y')
  await check(updated)
  const selectMark = () =>
    mark.evaluate((el) => {
      const text = el.firstChild
      getSelection().setBaseAndExtent(text, 0, text, text.length)
    })
  await selectMark()
  await insert('绕湖骑车')
  await check('绕湖骑车')
  await selectMark()
  await key('Backspace')
  await check('')
  await insert('徒步')
  await check('徒步')
  await key('Control+z')
  await check('')
  await key('Control+z')
  await check('绕湖骑车')
  await key('Control+z')
  await check(updated)
  await app.shot('notes-edit')
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await check(updated)
  await btn('私人笔记').click()
  const type = (name) => btn(name, drawer.locator('header')).click()
  await query.fill('湖')
  assert.equal(await rows.count(), 2)
  await type('标注')
  assert.equal(await rows.count(), 1)
  assert.match(await rows.textContent(), /沿湖绿道/)
  await type('标签')
  assert.equal(await rows.count(), 1)
  assert.match(await rows.textContent(), /湖畔慢散步看花/)
  await query.fill('路线')
  assert.equal(await rows.count(), 2)
  await type('心得')
  await query.fill('清晨')
  assert.equal(await rows.count(), 2)
  await btn('路线', drawer).click()
  assert.equal(await rows.count(), 1)
  await app.shot('notes-filter')
  await query.fill('不存在')
  assert.equal(await rows.count(), 0)
  await type('全部')
  await btn('全部标签', drawer).click()
  await query.fill('湖')
  assert.equal(await rows.count(), 2)
  await type('心得')
  await query.fill('清晨')
  await btn('路线', drawer).click()
  await query.focus()
  await key('Enter')
  await drawer.waitFor({ state: 'hidden' })
  await delay(350)
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(source.replace(quote, updated)))
  assert.deepEqual(app.errors, [])
} finally {
  await app.quit()
}
app = await launch([file], profile)
try {
  const original = app.page.locator('.paper mark[data-note="' + id + '"]')
  assert.equal(await original.innerText(), '湖畔慢散步看花')
  await original.click()
  assert.equal(await app.page.locator('.bubble textarea').inputValue(), memo)
  await btn('移除标签 路线', app.page).waitFor()
  assert.deepEqual(app.errors, [])
  console.log('PASS edited highlights, private note filters, saved Markdown and reopen')
} finally {
  await app.quit()
}
