import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { root, launch } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-landing-'))
const file = path.join(dir, '样稿.md')
const links = [
  '[选项\\[甲\\]](<报告 (草稿) 后方文字.md>)',
  '[注\\[乙\\]](draft.md "解释 (旧) 后方文字")',
  '[参照][报告]',
  '<https://example.org/draft>',
]
const sample = (edited = -1) =>
  [...links.map((s, i) => s + (i === edited ? ' 后补方文字' : ' 后方文字')), '[报告]: draft.md'].join('\n\n')
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(sample()))
const { page, quit, errors } = await launch([file], path.basename(dir) + '/profile')
const save = async (expected) => {
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(expected).toString())
}
try {
  page.setDefaultTimeout(6000)
  for (let i = 0; i < links.length; i++) {
    const line = page.locator('.paper.read p').nth(i)
    await line.locator('a').waitFor()
    const point = await line.evaluate((p) => {
      const n = p.lastChild
      const i = n.data.indexOf('方')
      const r = new Range()
      r.setStart(n, i)
      r.setEnd(n, i + 1)
      const rect = r.getBoundingClientRect()
      return { x: rect.left + 2, y: rect.top + rect.height / 2 }
    })
    await page.mouse.dblclick(point.x, point.y)
    await page.locator('.paper.live').waitFor()
    await page.keyboard.insertText('补')
    await save(sample(i))
    await page.keyboard.press('Control+z')
    await save(sample())
    await page.keyboard.press('Control+e')
  }
  console.log('PASS editing after links with repeated destination or title text, reference and autolink')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
