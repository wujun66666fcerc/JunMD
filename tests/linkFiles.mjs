import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-files-'))
const file = path.join(dir, '游记.md')
const profile = path.join(dir, 'profile')
const shared = '资料/说明和参考/前几次旅行收集的各种草稿与文字说明/日期不详的附录'
const title = '小镇[北] (终) #5%'
const src = '正文结尾\n\n下一行。'
fs.writeFileSync(file, src)
fs.mkdirSync(profile)
const records = {}
const create = (i, branch, name) => {
  const doc = 'f' + i
  const dirName = branch ? path.join(dir, shared, branch) : dir
  fs.mkdirSync(dirName, { recursive: true })
  const full = path.join(dirName, name)
  fs.writeFileSync(full, '# ' + branch + '文档' + i)
  records[doc] = { id: doc, name, path: full, assets: [], tags: [], notes: [] }
  return { id: 'row' + i, name: '', doc, children: [] }
}
const children = [
  create(0, '', title + ' 另一份.md'),
  create(1, '东区', title + '.md'),
  create(2, '西区', title + '.md'),
]
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [{ id: 'junmd-home', name: 'Home', fold: true, children }],
  }),
)
const { page, errors, quit, shot } = await launch([file], path.relative(root, profile))
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const key = async (name) => {
  await page.keyboard.press(name)
  await frame()
}
const input = page.locator('dialog input')
const save = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename').dataset.saveState === 'saved')
}
try {
  page.setDefaultTimeout(5200)
  await page.setViewportSize({ width: 760, height: 560 })
  await page.waitForSelector('.paper.read p')
  await key('Control+e')
  await key('Control+Home')
  await key('End')
  await key('Control+k')
  await input.fill(title)
  await frame()
  const shown = await page.locator('.linkResults button').evaluateAll((rows) =>
    rows.map((el) => {
      const d = el.querySelector('small')
      const label = el.querySelector('span').firstChild.textContent
      const node = d.firstChild
      const chars = [...'东西']
      const visible = chars.filter((c) => {
        const i = node?.textContent.indexOf(c) ?? -1
        if (i < 0) return false
        const r = document.createRange()
        r.setStart(node, i)
        r.setEnd(node, i + 1)
        const x = r.getBoundingClientRect()
        const v = d.getBoundingClientRect()
        return x.left >= v.left - 1 && x.right <= v.right + 1
      })
      return { label, visible }
    }),
  )
  console.log('file choices', shown)
  if (process.argv.includes('--shots')) await shot('link-duplicates')
  await input.fill('西区')
  await key('Enter')
  await save()
  const expected = src.replace(
    '正文结尾',
    '正文结尾[小镇\\[北\\] (终) #5%.md](<' + shared + '/西区/小镇[北] (终) %235%25.md>)',
  )
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), expected)
  const live = page.locator('.paper.live p').first()
  await key('Control+End')
  await frame()
  const text = await live.innerText()
  console.log('live', text)
  if (process.argv.includes('--shots')) await shot('link-file-live')
  await key('Control+e')
  const link = page.locator('.paper.read a')
  assert.equal(await link.innerText(), title + '.md')
  await link.click()
  await page.getByRole('heading', { name: '西区文档2' }).waitFor()
  await key('Alt+ArrowLeft')
  await page.waitForSelector('.paper.read p')
  await key('Control+e')
  await key('Control+z')
  await save()
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), src)
  assert.deepEqual(errors, [])
  assert.equal(text, '正文结尾' + title + '.md')
  assert.deepEqual(shown.slice(0, 2), [
    { label: title + '.md', visible: ['东'] },
    { label: title + '.md', visible: ['西'] },
  ])
} finally {
  await quit()
}
