import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const head = '| 主题 | 代办 | 备注 |\n| :--- | :---: | ---: |\n'
const base = [
  ['甲', '只读一', '周一'],
  ['乙', '只读二', '周二'],
  ['保留', '只读三', '周三'],
]
const table = (rows) => head + rows.map((row) => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n表格外文字'
const bytes = (t) => Buffer.from('\ufeff' + t.replaceAll('\n', '\r\n'))
const orig = bytes(table(base))
const { page, quit, errors, shot, key, live, save, paste } = await openTable('本周', orig)
async function check(name, plain, html, rows) {
  await live.locator('td').first().click()
  await key('Control+a')
  assert.equal(await page.evaluate(() => getSelection().toString()), '甲')
  await paste(plain, html)
  const actual = await save()
  const grid = base.map((r) => [...r])
  rows.forEach((row, i) => row.forEach((v, j) => (grid[i][j] = v)))
  const visual = await live
    .locator('tbody tr')
    .evaluateAll((rs) =>
      rs.map((r) => [...r.cells].map((td) => td.innerText.trim().replaceAll('\u200b', ''))),
    )
  assert.deepEqual(
    visual,
    grid.map((row) => row.map((s) => s.replaceAll('\\|', '|'))),
    name,
  )
  assert(actual.equals(bytes(table(grid))), name)
  if (process.argv.includes('--shots') && name === 'quoted') await shot('grid-paste')
  if (!actual.equals(orig)) {
    await key('Control+z')
    assert((await save()).equals(orig))
  }
}
try {
  await page.locator('.paper.read td').first().dblclick()
  await live.waitFor()
  const rows = '<table><tr><td>新项</td></tr><tr><td>次项</td></tr></table>'
  await check('one-column', '新项\r\n次项\r\n', rows, [['新项'], ['次项']])
  await check('html-only', null, rows, [['新项'], ['次项']])
  await check(
    'fallback',
    '上半天\n下半天\t右格\n另项\t新项',
    '<table><tr><td>上半天<br>下半天</td><td>右格</td></tr><tr><td>另项</td><td>新项</td></tr></table>',
    [
      ['上半天 下半天', '右格'],
      ['另项', '新项'],
    ],
  )
  await check(
    'merged',
    null,
    '<table><tr><th colspan="2">项目</th><th rowspan="2">月份</th></tr><tr><td rowspan="2">合并</td><td>说明</td></tr><tr><td>备忘</td><td>今日</td></tr></table>',
    [
      ['项目', , '月份'],
      ['合并', '说明'],
      [, '备忘', '今日'],
    ],
  )
  await check('formatted', '0012\t5%\n', '<table><tr><td>12</td><td>0.05</td></tr></table>', [['0012', '5%']])
  await check('mixed', '上方\n下方', '<div>上方</div><table><tr><td>下方</td></tr></table>', [['上方 下方']])
  await check('empty', '\t列二\t\r\n乙二\t\t周四\r\n', '', [
    ['', '列二', ''],
    ['乙二', '', '周四'],
  ])
  await check('broken', '"单格\t说明\n应保留', '', [['"单格 说明 应保留']])
  await check('quoted', '"上半天\n下半天"\t"读 ""书"""\r\n寄信\t备份\r\n', '', [
    ['上半天 下半天', '读 "书"'],
    ['寄信', '备份'],
  ])
  await check('quoted-tab', '"两\t格"\t保管\r\n', '', [['两 格', '保管']])
  await check('multi', '分开\n两行', '', [['分开 两行']])
  await check('simple', '项目一\t名称\r\n项目二\t是|否\r\n', '', [
    ['项目一', '名称'],
    ['项目二', '是\\|否'],
  ])
  await live.locator('td').first().click()
  await key('Control+a')
  await paste(Array(599).fill('上').join('\n') + '\n' + Array(200).fill('下').join('\t'))
  await page
    .getByText(/粘贴会补出/)
    .first()
    .waitFor()
  assert.equal(await page.evaluate(() => getSelection().toString()), '甲')
  assert((await save()).equals(orig))
  await check('retry', '甲一\t乙一', '', [['甲一', '乙一']])
  assert.deepEqual(errors, [])
  console.log(
    'PASS paste quoted tables and single columns, preserve merged neighbors, saved bytes, undo and visible cells',
  )
} finally {
  await quit()
}
