import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'durable-notes-'))
const file = path.join(dir, '双线.md'),
  copy = path.join(dir, '一条线.md'),
  profile = path.basename(dir) + '/profile'
const quote = '记得带伞',
  memo = '只在西线下车 ☔'
const a = '东线，**' + quote + '**。',
  b = '西线，**' + quote + '**。',
  tail = '下一站。'
const raw = [a, b, tail].join('\n\n'),
  changed = [a, tail].join('\n\n')
const bytes = (t) => '\ufeff' + t.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(raw))
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
async function close(app) {
  const start = Date.now()
  await app.page
    .evaluate(() =>
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { action: 'closing' } })),
    )
    .catch(() => {})
  for (let i = 0; i < 80 && app.child.exitCode === null; i++) await app.delay(60)
  assert.equal(app.child.exitCode, 0)
  console.log('normal close in ms', Date.now() - start)
}
const mark = async (page, where) => {
  await page.locator(where).evaluate((el) => {
    const r = new Range()
    r.selectNodeContents(el)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.locator('.annotator').waitFor()
}
const open = async (source) => {
  const app = await launch([source], profile)
  const p = app.page
  await p.waitForSelector('.filename')
  if (await p.locator('.writer').count()) await button(p, '源码').click()
  await p.locator('.paper.read').first().waitFor()
  await p.evaluate((dest) => {
    window.dest = dest
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (!['destination', 'exportDestination'].includes(m.op)) return send(m)
      native.dispatchEvent(
        new MessageEvent('message', { data: { id: m.id, result: { path: window.dest, hash: '' } } }),
      )
    }
  }, copy)
  return app
}
async function output(p, type, loose) {
  const name = path.join(dir, type + '.html')
  await p.evaluate((f) => (window.dest = f), name)
  await p.keyboard.press('Control+p')
  const box = p.locator('.exportChoices input[type=checkbox]')
  await box.waitFor()
  assert.equal(await box.isChecked(), false)
  if (type !== 'plain') await box.check()
  await p.locator('[data-format=html]').click()
  await box.waitFor({ state: 'hidden' })
  const html = fs.readFileSync(name, 'utf8')
  const data = await p.evaluate((html) => {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return [
      doc.querySelector('mark')?.closest('p')?.textContent,
      doc.querySelector('details')?.closest('section')?.querySelector('h2')?.textContent,
    ]
  }, html)
  assert.equal(html.includes(memo), type !== 'plain')
  assert(!html.includes(dir))
  if (loose) assert.deepEqual(data, [undefined, '需重新关联的笔记'])
  else if (type === 'plain') assert(!html.includes('需重新关联的笔记') && !html.includes('<mark '))
  else assert.equal(data[0], '西线，' + quote + '。')
  console.log('PASS', type, 'HTML', data)
}
const initial = await open(file)
try {
  const p = initial.page
  await mark(p, '.paper.read p:has-text("西线") strong')
  await button(p, '写心得').click()
  await p.locator('.bubble textarea').fill(memo)
  await button(p, '完成').click()
  await button(p, '源码').click()
  await p.locator('.writer').evaluate(
    (el, [from, to]) => {
      el.focus()
      el.setSelectionRange(from, to)
    },
    [a.length + 2, a.length + b.length + 4],
  )
  await p.keyboard.press('Delete')
  await p.keyboard.press('Control+Shift+s')
  await p.locator('.filename').filter({ hasText: '一条线.md' }).waitFor()
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(raw))
  assert.equal(fs.readFileSync(copy, 'utf8'), bytes(changed))
  await button(p, '源码').click()
  await p.locator('.paper.read').waitFor()
  assert.equal(await p.locator('mark[data-note]').count(), 0)
  await output(p, 'plain', false)
  await output(p, 'detached', true)
  assert.deepEqual(initial.errors, [])
  await close(initial)
} finally {
  await initial.quit()
}
const reopened = await open(copy)
try {
  const p = reopened.page
  await button(p, '私人笔记').click()
  const row = p.locator('.notelist > button').filter({ hasText: memo })
  assert((await row.innerText()).includes('需重新关联'))
  await row.click()
  await mark(p, '.paper.read p:has-text("下一站")')
  await button(p, '关联到此处').click()
  assert.equal(await p.locator('.bubble textarea').inputValue(), memo)
  await button(p, '完成').click()
  assert.equal(await p.locator('.paper.read mark').innerText(), tail)
  assert.deepEqual(reopened.errors, [])
  await close(reopened)
} finally {
  await reopened.quit()
}
for (const source of [file, copy]) {
  const app = await open(source)
  const p = app.page
  try {
    await p.locator('.paper.read mark').first().waitFor()
    const text = source === file ? '西线，' + quote + '。' : tail
    const marked = () => p.locator('.paper.read p:has(mark)').allTextContents()
    assert.deepEqual(await marked(), [text])
    if (source === file) await output(p, 'located', false)
    else {
      await button(p, '左右分栏').click()
      await p.locator('.paper.read mark').nth(1).waitFor()
      assert.deepEqual(await marked(), [text, text])
    }
    assert.deepEqual(app.errors, [])
  } finally {
    await app.quit()
  }
}
assert.equal(fs.readFileSync(file, 'utf8'), bytes(raw))
assert.equal(fs.readFileSync(copy, 'utf8'), bytes(changed))
console.log('PASS original and copy keep independent notes after reattachment, reopen and split')
