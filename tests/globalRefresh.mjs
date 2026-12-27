import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root, rewriteSample } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'search-external-'))
const home = path.join(dir, '当前.md')
const hidden = path.join(dir, '资料.md')
const profile = path.join(dir, 'profile')
const original = '开始'
const first = '# 资料\r\n\r\n全库中的唯一目标写在这里。'
const updated = '新加了一段，位置已经改变。\r\n\r\n' + first
fs.writeFileSync(home, original)
fs.writeFileSync(hidden, first)
fs.mkdirSync(profile)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records: { m: { id: 'm', name: '资料.md', path: hidden, tags: [], notes: [], assets: [] } },
    tree: [{ id: 'junmd-home', name: 'Home', children: [{ id: 'a', name: '', doc: 'm', children: [] }] }],
  }),
)
const { page, delay, errors, quit } = await launch([home], path.relative(root, profile))
const input = page.locator('.global input')
const results = page.locator('.results button')
const key = (k) => page.keyboard.press(k)
const checks = []
function check(name, ok) {
  console.log(ok ? 'PASS' : 'FAIL', name)
  if (!ok) checks.push(name)
}
const query = async (word) => {
  if (!(await input.isVisible())) await key('Control+Shift+f')
  await input.fill(word)
  await page.waitForSelector('.results[aria-busy=false]', { state: 'attached' })
}
const current = () =>
  page.evaluate(() =>
    [...(CSS.highlights.get('find-current') ?? [])]
      .map((h) => {
        const r = new Range()
        r.setStart(h.startContainer, h.startOffset)
        r.setEnd(h.endContainer, h.endOffset)
        return r.toString()
      })
      .join(''),
  )
try {
  await page.waitForSelector('.paper.read')
  await query('唯一目标')
  assert.equal(await results.count(), 1)
  await rewriteSample(hidden, updated)
  await results.first().click()
  await input.waitFor({ state: 'hidden' })
  await delay(250)
  check('result follows a unique passage moved by an external edit', (await current()) === '唯一目标')
  await key('Alt+ArrowLeft')
  await page.locator('.filename').filter({ hasText: '当前.md' }).waitFor()
  await delay(500)
  await rewriteSample(hidden, '# 新稿\r\n\r\n仅有这个新的词。')
  await query('新的词')
  const fresh = await results.count()
  check('reopening search refreshes a clean hidden document', fresh === 1)
  if (fresh) {
    await rewriteSample(hidden, '# 已移走\r\n\r\n不再匹配。')
    await key('Enter')
    await delay(650)
    check(
      'vanished result refreshes without opening unrelated text',
      (await input.isVisible()) &&
        (await results.count()) === 0 &&
        (await page.locator('.filename').textContent()).includes('当前.md'),
    )
  }
  if (await input.isVisible()) await key('Escape')
  if ((await page.locator('.filename').textContent()).includes('当前.md')) {
    await key('Control+/')
    const writer = page.locator('.writer')
    await writer.waitFor()
    await key('Control+End')
    await page.keyboard.insertText('没有落盘')
    await query('没有落盘')
    check(
      'active edits are searchable before autosave',
      (await results.count()) === 1 && fs.readFileSync(home, 'utf8') === original,
    )
    await key('Escape')
    await key('Control+z')
    assert.equal(await writer.inputValue(), original)
  }
  assert.deepEqual(errors, [])
  assert.equal(fs.readFileSync(home, 'utf8'), original)
} finally {
  await quit()
}
assert.deepEqual(checks, [])
