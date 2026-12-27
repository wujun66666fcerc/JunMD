import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'footnote-links-'))
const file = path.join(dir, '函数说明.md')
const output = path.join(dir, '说明.html')
const pad = '运行完毕，继续查看下一行的值。'.repeat(60)
const src = [
  '# 函数说明',
  '第一处[^a] 和 [章节入口](#fn1-1) 与 [回引章节](#fnref1-1)',
  pad,
  '## fn1',
  pad,
  '第二处也引用[^a]',
  pad,
  '## fnref1',
  pad,
  '## fnref11',
  pad,
  '[^a]: 这里提供补充信息。',
].join('\n\n')
fs.writeFileSync(file, src)
const { page, errors, quit } = await launch([file], path.basename(dir) + '/profile')
try {
  const note = page.locator('.footnotes .footnote-item')
  await note.waitFor({ state: 'attached' })
  const frame = () =>
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const top = () =>
    page
      .locator('.scroll')
      .first()
      .evaluate((el) => el.scrollTop)
  const offset = (el) =>
    el.evaluate((e) => e.getBoundingClientRect().y - e.closest('.scroll').getBoundingClientRect().y)
  const refs = page.locator('.footnote-ref a')
  const backs = page.locator('.footnote-backref')
  const failures = []
  await refs.first().click()
  await frame()
  if (
    !(await note.evaluate(
      (el) => el.getBoundingClientRect().bottom <= el.closest('.scroll').getBoundingClientRect().bottom + 1,
    ))
  )
    failures.push('first reference')
  for (const which of [1, 0]) {
    await backs.nth(which).click()
    await frame()
    const dy = await offset(refs.nth(which))
    if (Math.abs(dy - 40) > 2 && (await top()) > 1) failures.push('backlink ' + which + ' at ' + dy)
    if (which === 1) {
      await refs.nth(1).click()
      await frame()
      if (
        !(await note.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <= el.closest('.scroll').getBoundingClientRect().bottom + 1,
        ))
      )
        failures.push('second reference')
    }
  }
  for (const [i, name] of ['章节入口', '回引章节'].entries()) {
    await page.getByRole('link', { name }).click()
    await frame()
    if (Math.abs((await offset(page.locator('.paper h2').nth(i))) - 40) > 2) failures.push(name)
  }
  await page.evaluate((output) => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'exportDestination') return send(m)
      chrome.webview.dispatchEvent(
        new MessageEvent('message', { data: { id: m.id, result: { path: output, hash: '' } } }),
      )
    }
  }, output)
  await page.keyboard.press('Control+p')
  await page.locator('.exportChoices [data-format="html"]').click()
  await page.waitForSelector('.exportChoices', { state: 'detached' })
  const html = fs.readFileSync(output, 'utf8')
  const result = await page.evaluate((html) => {
    const d = new DOMParser().parseFromString(html, 'text/html')
    const ids = [...d.querySelectorAll('[id]')].map((el) => el.id)
    const links = [...d.querySelectorAll('a[href^="#"]')].map((el) => el.hash.slice(1))
    return { ids, links }
  }, html)
  console.log('footnotes and headings', result, failures)
  assert.equal(new Set(result.ids).size, result.ids.length)
  assert.deepEqual(result.links, ['fn1', 'fn1-1', 'fnref1-1', 'fn1', 'fnref1', 'fnref1:1'])
  for (const id of result.links) assert(result.ids.includes(id))
  assert.deepEqual(failures, [])
  assert.equal(fs.readFileSync(file, 'utf8'), src)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
