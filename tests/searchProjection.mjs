import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'search-projection-'))
const file = path.join(dir, '定位.md')
const text =
  [
    '# 甲',
    '乙',
    '甲**乙**',
    '[链接](https://example.org/hit) hit **hit** *hit* `hit` &amp; hit',
    '> 甲\n> 乙',
    '- [x] hit\n  - nested hit',
    '| A | B |\n| --- | --- |\n|hit| **hit** |',
    '~~~js\nconst hit = "hit"\n~~~',
    '  ~~~text\n\t制表行\n  后一行\n  ~~~',
    '$a+b$ hit',
    '$$\nx+y\n$$',
  ].join('\n\n') + '\n'
fs.writeFileSync(file, text)
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const query = page.locator('.find input').first()
const count = page.locator('.find small')
const pattern = page.getByRole('button', { name: '正则表达式', exact: true }).first()
async function fragments(name = 'find-current') {
  return page.evaluate((key) => {
    const ranges = CSS.highlights.get(key)
    return ranges
      ? Array.from(ranges, (r) => {
          const range = new Range()
          range.setStart(r.startContainer, r.startOffset)
          range.setEnd(r.endContainer, r.endOffset)
          return range.toString()
        })
      : []
  }, name)
}
try {
  await page.waitForSelector('.paper.read')
  for (const mode of ['read', 'live']) {
    if (mode === 'live') await key('Control+e')
    const paper = page.locator('.paper.' + mode)
    await paper.waitFor()
    const mutations = await paper.evaluateHandle((el) => {
      const state = { count: 0 }
      new MutationObserver((r) => (state.count += r.length)).observe(el, {
        childList: true,
        subtree: true,
        characterData: true,
      })
      return state
    })
    await key('Control+f')
    await query.fill('甲乙')
    assert.equal(await count.innerText(), '0/0')
    assert.equal(await paper.locator('mark.match').count(), 0, 'unrelated fragments must not be highlighted')
    assert.deepEqual(await fragments('find-matches'), [])
    await query.fill('hit')
    assert.equal(await count.innerText(), '1/13')
    assert.deepEqual(await fragments(), [], 'a hidden URL must not borrow the visible result')
    assert.deepEqual(await fragments('find-matches'), Array(12).fill('hit'))
    for (let i = 2; i <= 13; i++) {
      await key('Enter')
      assert.equal(await count.innerText(), i + '/13')
      assert.equal((await fragments()).join(''), 'hit', 'visible result ' + i)
    }
    await key('Enter')
    assert.deepEqual(await fragments(), [])
    await query.fill('制表行')
    assert.equal((await fragments()).join(''), '制表行')
    await query.fill('后一行')
    assert.equal((await fragments()).join(''), '后一行')
    await query.fill('const hit')
    assert.equal((await fragments()).join(''), 'const hit', 'all syntax tokens must be current')
    await pattern.click()
    await query.fill('const\\s+h.t')
    await count.getByText('1/1').waitFor()
    assert.equal((await fragments()).join(''), 'const hit')
    if (process.argv.includes('--shots')) await shot('search-projection-' + mode)
    await query.fill('\\t')
    await page.waitForFunction(() =>
      [...(CSS.highlights.get('find-current') || [])].some((r) =>
        r.startContainer.textContent.includes('制表行'),
      ),
    )
    assert.equal((await fragments()).join(''), mode === 'read' ? '  ' : '\t')
    if (process.argv.includes('--shots')) await shot('search-projection-tab-' + mode)
    await pattern.click()
    await key('Escape')
    assert.deepEqual(await fragments('find-matches'), [])
    assert.deepEqual(await fragments(), [])
    assert.equal(await mutations.evaluate((state) => state.count), 0, 'find must not rewrite document nodes')
    console.log(
      'PASS source projection, hidden URL, formatted text, tables, lists, code, regex, no mutations',
      mode,
    )
  }
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
