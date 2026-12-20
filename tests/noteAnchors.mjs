import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'note-anchors-'))
const file = path.join(dir, '重复引用.md')
const profile = path.basename(dir) + '/data'
const figure = '![对照图|90](同图.svg)'
const text = ['原句。', '候选位置。', figure + figure + '![右图|90](同图.svg)'].join('\n\n')
fs.copyFileSync('tests/sample.svg', path.join(dir, '同图.svg'))
fs.writeFileSync(file, text)
const app = await launch([file], profile)
const { page, errors, delay } = app
const btn = (name) => page.getByRole('button', { name, exact: true })
const photos = page.locator('.paper .photo')
const which = () => photos.evaluateAll((nodes) => nodes.map((n) => n.dataset.pen ?? '-'))
const select = async (i) => {
  await page
    .locator('.paper p')
    .nth(i)
    .evaluate((el) => {
      const r = new Range()
      r.selectNodeContents(el)
      getSelection().removeAllRanges()
      getSelection().addRange(r)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await page.locator('.annotator').waitFor()
}
try {
  await photos.nth(2).waitFor()
  await photos.nth(1).click()
  await btn('记号笔').click()
  assert.deepEqual(await which(), ['-', 'pen', '-'], '连续重复图片只标记所选那张')
  await photos.nth(1).click()
  await btn('荧光笔').click()
  await page.locator('.bubble textarea').fill('第二张图')
  await btn('完成').click()
  for (const i of [0, 1]) {
    await photos.nth(i).evaluate((el) => {
      const range = new Range()
      range.selectNode(el)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      el.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    await btn('写心得').click()
    assert.equal(await page.locator('.bubble textarea').inputValue(), i === 1 ? '第二张图' : '')
    await page.keyboard.press('Escape')
    assert.deepEqual(await which(), ['-', 'highlight', '-'])
  }
  await photos.nth(2).click()
  await btn('记号笔').click()
  assert.deepEqual(await which(), ['-', 'highlight', 'pen'])
  await select(0)
  await btn('荧光笔').click()
  await page.locator('mark.highlight').click()
  await page.locator('.bubble textarea').fill('原有内容')
  await btn('记号笔').click()
  await btn('完成').click()
  await btn('源码').click()
  const writer = page.locator('.writer')
  await writer.fill(text.replace('原句。', '改过的句子。').replace(figure, ''))
  await btn('源码').click()
  assert.deepEqual(await which(), ['-', 'pen'], '缺少同组图片时不要把笔记转给剩余图片')
  const reattach = async () => {
    await btn('私人笔记').click()
    await page.locator('.notelist > button').filter({ hasText: '原有内容' }).click()
  }
  await reattach()
  await page.keyboard.press('Escape')
  await select(1)
  assert.equal(await btn('关联到此处').count(), 0)
  await page.keyboard.press('Escape')
  await reattach()
  await select(1)
  await btn('关联到此处').click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), '原有内容')
  assert.equal(await page.locator('mark.pen').innerText(), '候选位置。')
  await btn('完成').click()
  await btn('源码').click()
  await writer.focus()
  await page.keyboard.press('Control+z')
  await delay(90)
  assert.equal(await writer.inputValue(), text)
  await btn('源码').click()
  await delay(400)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.deepEqual(await which(), ['-', 'highlight', 'pen'])
  await btn('源码').click()
  const repeated = '候选位置。'
  await writer.fill(
    '甲'.repeat(50) +
      '\n\n' +
      repeated +
      '\n\n' +
      '甲'.repeat(50) +
      '\n\n' +
      repeated +
      '\n\n' +
      '甲'.repeat(50),
  )
  await btn('源码').click()
  await reattach()
  await select(3)
  await btn('关联到此处').click()
  assert.equal(
    await page.locator('.paper p').nth(3).locator('mark.pen').count(),
    1,
    '重新关联到相同原句后应立即标记',
  )
  assert.equal(await page.locator('.paper p').nth(1).locator('mark.pen').count(), 0)
  await btn('完成').click()
  await select(1)
  await btn('写心得').click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), '', '相同原句的另一处应打开新心得')
  await page.keyboard.press('Escape')
  await select(3)
  await btn('写心得').click()
  assert.equal(await page.locator('.bubble textarea').inputValue(), '原有内容')
  assert.equal(await page.locator('mark[data-note]').count(), 1)
  await btn('完成').click()
  assert.deepEqual(errors, [])
  console.log(
    'PASS disambiguate repeated images, orphan safety, cancel/restore annotation, undo Markdown independently',
  )
} finally {
  await app.quit()
}
