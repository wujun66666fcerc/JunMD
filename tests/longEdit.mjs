import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'longEdit-'))
const file = path.join(dir, '长文.md')
const src = [
  '开头',
  ...Array.from({ length: 58 }, (_, i) => '段落 ' + i + '\n\n~~~js\nlet n=' + i + '\n~~~\n\n独立行 ' + i),
  '# 保持折叠',
  '## 折叠中的标题',
  '标题后的内容。',
  '# 目标章节',
  '目标章节后的段落。\n\n'.repeat(80),
].join('\n\n')
fs.writeFileSync(file, src)
const { page, delay, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const click = (label) => page.getByRole('button', { name: label, exact: true }).click()
const check = async (text) => {
  const at = await page
    .locator('.paper section')
    .evaluateAll((items) => items.map((n) => Number(n.dataset.from)))
  let index = 0
  for (const part of text.trimEnd().split('\n\n')) {
    assert.equal(at.shift(), index, part)
    index += part.length + 2
  }
  assert.equal(at.length, 0)
  assert.equal(await page.locator('.heading').count(), 2)
}
try {
  await page.waitForSelector('.paper.read')
  await click('折叠子章节')
  await page.locator('.paper p').first().dblclick()
  await page.waitForSelector('.paper.live')
  await page.keyboard.press('End')
  await page.keyboard.insertText('abcdef')
  await delay(130)
  await check('开头abcdef' + src.slice(2))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('新的一段')
  await delay(150)
  await check('开头abcdef\n\n新的一段' + src.slice(2))
  await click('目标章节')
  await delay(140)
  const distance = await page.evaluate(
    () =>
      document.querySelectorAll('.live h1')[1].getBoundingClientRect().top -
      document.querySelector('.scroll').getBoundingClientRect().top,
  )
  assert.ok(Math.abs(distance - 40) < 2, distance)
  await click('展开子章节')
  await page.locator('.heading button[title=折叠中的标题]').waitFor()
  await page.locator('.paper h2').click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('末尾')
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    '开头abcdef\n\n新的一段' + src.slice(2).replace('## 折叠中的标题', '## 折叠中的标题末尾'),
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS heading folds, offsets after real edits across render groups, outline jump and edit after long insertion',
  )
} catch (e) {
  await shot('long-edit-failure')
  throw e
} finally {
  await quit()
}
