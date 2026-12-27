import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'find-window-'))
const md = path.join(dir, '茶园.md')
const live = process.argv.includes('--live')
const compare = process.argv.includes('--compare')
const paragraph = process.argv.includes('--paragraph')
const regex = process.argv.includes('--regex')
const size = Number(process.argv.find((a) => /^\d+$/.test(a))) || 3200
const source = paragraph
  ? '青山里有青茶。'.repeat(size)
  : Array.from({ length: size }, (_, i) => '第 ' + i + ' 行，青山里有青茶。').join('\n\n')
const n = size * 2
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
fs.writeFileSync(md, bytes(source))
fs.writeFileSync(
  path.join(dir, 'workspace.json'),
  JSON.stringify({ version: 1, started: true, prefs: { compareSource: compare } }),
)
const { page, errors, quit, shot } = await launch([md], path.basename(dir))
try {
  const key = (k) => page.keyboard.press(k)
  await page.waitForSelector('.paper.read p')
  if (live || compare) await key('Control+e')
  const view = page.locator('.scroll.scroller')
  const count = page.locator('.find small')
  const word = page.getByRole('textbox', { name: '查找当前文档' })
  async function check(label, active = false) {
    const row = await view.evaluate(
      async (el, { active, paragraph }) => {
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
        const all = CSS.highlights.get('find-matches')
        const [current] = CSS.highlights.get('find-current')
        const box = el.getBoundingClientRect()
        const anchor = document.createRange()
        let first = Infinity,
          last = -Infinity
        const p = active
          ? current.startContainer.parentElement.closest('p')
          : document
              .elementFromPoint(box.x + box.width * 0.4, box.y + box.height * 0.6)
              ?.closest('section')
              ?.querySelector('p')
        const rows = p
          ? [p]
          : Array.from(el.querySelectorAll('.paper p'))
              .filter((e) => {
                const r = e.getBoundingClientRect()
                return r.bottom > box.top && r.top < box.bottom
              })
              .slice(-2)
        const members = new Map(rows.map((p) => [p, 0]))
        for (const r of all) {
          const match = r.startContainer.parentElement.closest('p')
          if (members.has(match)) members.set(match, members.get(match) + 1)
          if (paragraph) {
            anchor.setStart(r.startContainer, r.startOffset)
            anchor.setEnd(r.endContainer, r.endOffset)
            const pos = anchor.getBoundingClientRect()
            if (pos.bottom >= box.top && pos.top <= box.bottom) {
              first = Math.min(first, pos.top)
              last = Math.max(last, pos.bottom)
            }
          }
        }
        anchor.setStart(current.startContainer, current.startOffset)
        anchor.setEnd(current.endContainer, current.endOffset)
        const loc = anchor.getBoundingClientRect()
        return {
          visible: paragraph
            ? first < box.top + box.height * 0.4 && last > box.top + box.height * 0.55
            : members.size > 0 && Array.from(members.values()).every((n) => n === 2),
          size: all.size,
          current: anchor.toString(),
          inside: loc.top >= box.top - 1 && loc.bottom <= box.bottom + 1,
        }
      },
      { active, paragraph },
    )
    assert.equal(row.current, '青', label)
    assert(row.visible, label + JSON.stringify(row))
    if (active) assert(row.inside, label)
    assert(row.size < n / 2, label + ' avoid painting all matches ' + row.size)
  }
  await key('Control+h')
  if (regex) await page.getByRole('button', { name: '正则表达式', exact: true }).first().click()
  await word.fill(regex ? '青(?=山|茶)' : '青')
  await count.getByText('1/' + n, { exact: true }).waitFor()
  await check('first', true)
  await key('Shift+Enter')
  await count.getByText(n + '/' + n, { exact: true }).waitFor()
  await check('last', true)
  if (process.argv.includes('--shots')) await shot('find-dense-last')
  for (const f of [0.26, 0.27, 0.78, 0.49]) {
    await view.evaluate((el, f) => {
      el.scrollTop = el.scrollHeight * f
    }, f)
    await check('at ' + f)
  }
  await page.setViewportSize({ width: 880, height: 570 })
  await check('resize')
  await key('Enter')
  await check('wrap', true)
  await page.getByRole('textbox', { name: '替换为' }).fill('远')
  await page.getByRole('button', { name: '全部替换', exact: true }).first().click()
  await count.getByText('0/0', { exact: true }).waitFor({ timeout: 10000 })
  await key('Escape')
  await key('Control+s')
  await page.locator('.filename[data-save-state=saved]').waitFor({ timeout: 6000 })
  assert.equal(fs.readFileSync(md, 'utf8') === bytes(source.replaceAll('青', '远')), true)
  await key('Control+z')
  await key('Control+s')
  await page.locator('.filename[data-save-state=saved]').waitFor()
  assert.equal(fs.readFileSync(md, 'utf8') === bytes(source), true)
  assert.deepEqual(errors, [])
  console.log('PASS visible highlights, scroll, wrap, full replacement, undo', n, {
    live,
    compare,
    paragraph,
    regex,
  })
} finally {
  await quit()
}
