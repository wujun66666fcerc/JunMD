import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'empty-list-'))
const file = path.join(dir, '晨间计划.md')
const original = '1. \n\n\n1. 吃早餐\n\n## 下午\n\n- \n\n\n- 骑车去图书馆\n'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, bytes(original))
const { page, quit, shot, errors } = await launch([file], path.basename(dir) + '/profile')
const key = (k) => page.keyboard.press(k)
const live = page.locator('.paper.live')
const read = page.locator('.paper.read')
const issues = []
async function save(expected) {
  await key('Control+s')
  await page.locator('.filename[data-save-state="saved"]').waitFor()
  const disk = fs.readFileSync(file)
  assert(disk.equals(bytes(expected)), JSON.stringify(disk.toString('utf8')))
}
try {
  page.setDefaultTimeout(4000)
  await read.locator('ol').nth(1).waitFor()
  await key('Control+e')
  for (const [tag, prefix, word] of [
    ['ol', '1. ', '早起'],
    ['ul', '- ', '还书'],
  ]) {
    const count = async (el) => [await el.locator(tag).count(), await el.locator(tag + ' li').count()]
    await live
      .locator(tag + ' [data-run].stop')
      .first()
      .evaluate((el) => getSelection().collapse(el.firstChild, 1))
    await page.keyboard.insertText(word)
    await live
      .locator(tag + ' li')
      .filter({ hasText: word })
      .first()
      .waitFor()
    const next = original.replace(prefix, prefix + word)
    await save(next)
    const editing = await count(live)
    if (process.argv.includes('--shots')) await shot('list-merge-' + tag)
    await key('Control+e')
    await read.waitFor()
    const reading = await count(read)
    console.log(tag, 'editing / reading', editing, reading)
    assert.deepEqual(reading, [1, 2])
    if (editing.join() !== reading.join()) issues.push(tag)
    await key('Control+e')
    await live.waitFor()
    await key('Control+z')
    await save(original)
    assert.deepEqual(await count(live), [2, 2])
    await key('Control+y')
    await save(next)
    if ((await count(live)).join() !== '1,2') issues.push(tag + ' redo')
    await key('Control+z')
    await save(original)
  }
  assert.deepEqual(issues, [])
  assert.deepEqual(errors, [])
  console.log('PASS empty list items merge, undo and redo match reading with exact blank lines')
} finally {
  await quit()
}
