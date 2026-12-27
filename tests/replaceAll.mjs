import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'replace-all-'))
const file = path.join(dir, '周记.md')
const data = path.join(dir, 'profile')
const profile = path.join(data, 'workspace.json')
const saved = '\ufeff任务3\r\n\n~~~js\nconsole.log(1)\n~~~\n\n$$\nx+y\n$$\n\n任务3\n\n最后\r\n'
const source = (raw) => raw.slice(1).replaceAll('\r\n', '\n')
const code = (text) => ({
  codeZoom: { [text.indexOf('~~~')]: 145 },
  formulaZoom: { [text.indexOf('$$')]: 130 },
})
fs.writeFileSync(file, saved)
fs.mkdirSync(data)
fs.writeFileSync(
  profile,
  JSON.stringify({
    version: 1,
    started: true,
    records: {
      d: { id: 'd', name: '周记.md', path: file, notes: [], tags: [], assets: [], ...code(source(saved)) },
    },
  }),
)
const { page, delay, quit, errors } = await launch([file], path.relative(root, data))
const key = (k) => page.keyboard.press(k)
const writer = page.locator('.writer')
const query = page.locator('.find input').first()
const sub = page.locator('.find input').last()
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const scales = []
async function check(raw) {
  const text = source(raw)
  assert.equal(await writer.inputValue(), text)
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), raw)
  await delay(650)
  const { codeZoom, formulaZoom } = JSON.parse(fs.readFileSync(profile)).records.d
  scales.push([{ codeZoom, formulaZoom }, code(text)])
}
try {
  await page.waitForSelector('.paper.read')
  await key('Control+/')
  await writer.waitFor()
  await key('Control+h')
  await query.fill('任务3')
  await sub.fill('本周工作')
  await button('全部替换').click()
  const changed = saved.replaceAll('任务3', '本周工作')
  await check(changed)
  for (const k of ['Control+z', 'Control+y', 'Control+z']) {
    await key(k)
    await check(k === 'Control+y' ? changed : saved)
  }
  await button('正则表达式').click()
  await query.fill('任务3\\n')
  await sub.fill('完成')
  await page.locator('.find small').getByText('1/2').waitFor()
  await button('全部替换').click()
  await check(saved.replace(/任务3\r?\n/g, '完成'))
  await key('Control+z')
  await check(saved)
  for (const [actual, expected] of scales) assert.deepEqual(actual, expected)
  await key('Escape')
  await key('Control+/')
  await page.waitForSelector('.paper.read')
  assert.equal(
    await page.locator('.paper [data-code-at] .zoomGrip').first().getAttribute('aria-valuenow'),
    '145',
  )
  assert.equal(
    await page.locator('.paper [data-math-at] .zoomGrip').first().getAttribute('aria-valuenow'),
    '130',
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS disjoint replacements preserve intervening code and formula zoom, mixed endings, BOM, undo and redo',
  )
} finally {
  await quit()
}
