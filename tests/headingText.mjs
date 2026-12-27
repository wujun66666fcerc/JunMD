import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'heading-text-'))
const file = path.join(dir, '路线.md')
fs.copyFileSync('tests/sample.svg', path.join(dir, '封面.svg'))
const items = [
  ['API_v2', 'API_v2'],
  ['APIv2', 'APIv2'],
  ['`read_file` 说明', 'read_file 说明'],
  ['[文档入口](<保密路径.md#本地章节>)', '文档入口'],
  ['**模块** 与 A\\*B', '模块 与 A*B'],
  ['合计 &amp; 单价', '合计 & 单价'],
  ['![界面图|120](封面.svg) 细节', '界面图 细节'],
  ['内联 $a_b$ 公式', '内联 $a_b$ 公式'],
  ['[[外部手册#路线|路线说明]]', '路线说明'],
  ['`数组[位置]`', '数组[位置]'],
  ['下划线__保留__内容', '下划线__保留__内容'],
  ['重复', '重复'],
  ['**重复**', '重复'],
  ['重复-1', '重复-1'],
  ['结论!', '结论!'],
  ['结论?', '结论?'],
]
const pad = '沿着小径向北走。'.repeat(35)
const links = [
  ['有下划线', 'api_v2', 0],
  ['无下划线', 'apiv2', 1],
  ['旧的第二处', 'apiv2-1', 1],
  ['旧代码', 'readfile-说明', 2],
  ['新代码', 'read_file-说明', 2],
  ['读文档', '文档入口', 3],
  ['旧文档', '文档入口保密路径md本地章节', 3],
  ['重名', '重复-1', 12],
  ['显式后缀', '重复-1-1', 13],
  ['精确文字', '结论?', 15],
  ['精确编号', '结论-1', 15],
]
const src = [
  '开场白。',
  '# 目录',
  links.map(([title, hash]) => '[' + title + '](#' + hash + ')').join(' · '),
  pad,
  ...items.map(([title]) => '## ' + title + '\n\n' + pad),
  '标记 *Setext*\n下一行\n-----------',
  pad,
  pad,
  pad,
].join('\n\n')
const disk = (text) => Buffer.from('\ufeff' + text.replaceAll('\n', '\r\n'))
fs.writeFileSync(file, disk(src))
const { page, errors, quit, shot } = await launch([file], path.basename(dir) + '/profile')
const frame = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const key = async (k) => {
  await page.keyboard.press(k)
  await frame()
}
const input = page.getByRole('combobox', { name: '搜索章节或文档' })
const save = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
}
const titles = ['目录', ...items.map((row) => row[1]), '标记 Setext 下一行']
const outline = page.locator('.heading > button:last-child')
try {
  page.setDefaultTimeout(4000)
  await page.setViewportSize({ width: 1240, height: 850 })
  await page.waitForSelector('.paper.read h2')
  await frame()
  if (process.argv.includes('--shots')) await shot('heading-text')
  assert.deepEqual(await outline.allTextContents(), titles)
  for (const [title, , index] of links) {
    await page.getByRole('link', { name: title, exact: true }).first().click()
    await frame()
    const dy = await page
      .locator('.paper h2')
      .nth(index)
      .evaluate((el) => el.getBoundingClientRect().y - el.closest('.scroll').getBoundingClientRect().y)
    assert(Math.abs(dy - 40) < 2, title + ' picked the wrong section ' + dy)
    await key('Alt+ArrowLeft')
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop < 1)
  }
  console.log('PASS readable outline, exact title, collisions and older fragments')
  await key('Control+e')
  await page.locator('.live').waitFor()
  assert.deepEqual(await outline.allTextContents(), titles)
  for (const [name, id, escaped] of [
    ['API_v2', 'api_v2'],
    ['文档入口', '文档入口'],
    ['数组[位置]', '数组位置', '数组\\[位置\\]'],
  ]) {
    await key('Control+Home')
    await key('End')
    await key('Control+k')
    await input.waitFor()
    const displayed = await page
      .locator('.linkResults button span')
      .evaluateAll((rows) => rows.map((el) => el.firstChild.textContent))
    assert.deepEqual(displayed, titles)
    if (process.argv.includes('--shots') && name === 'API_v2') await shot('heading-choices')
    await input.fill(name)
    assert.equal(await page.locator('.linkResults [role=option]').count(), 1)
    await key('Enter')
    await save()
    const expected = src.replace(
      '开场白。',
      '开场白。[' + (escaped || name) + '](#' + encodeURIComponent(id) + ')',
    )
    assert(fs.readFileSync(file).equals(disk(expected)), name + ' inserted unexpected Markdown')
    await key('Control+z')
    await save()
    assert(fs.readFileSync(file).equals(disk(src)))
  }
  assert.deepEqual(errors, [])
  console.log('PASS Ctrl+K choices and insertion preserve visible labels, original source and undo')
} finally {
  await quit()
}
