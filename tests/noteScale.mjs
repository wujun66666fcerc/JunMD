import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
import { anchor } from '../src/noteAnchors.ts'
const dir = fs.mkdtempSync(path.join(root, 'note-scale-'))
const profile = path.join(dir, 'profile'),
  file = path.join(dir, '行程.md')
fs.mkdirSync(profile)
const word = '杭州',
  big = process.argv.includes('--large')
const N = big ? 10000 : 1600
const count = big ? 100 : 40
const text = Array.from({ length: N }, (_, i) => '站区 ' + i + '：杭州，下一站上海。').join('')
const notes = Array.from({ length: count }, (_, i) => {
  const j = i + 800
  const start = '站区 ' + j + '：'
  const note = {
    id: 'n' + j,
    quote: word,
    kind: 'highlight',
    color: '#ffcf46',
    memo: '第 ' + j + ' 站下车',
    tags: [],
  }
  anchor(note, text, text.indexOf(start) + start.length)
  return note
})
fs.writeFileSync(file, text)
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    prefs: { compareSource: true },
    records: {
      book: { id: 'book', name: path.basename(file), path: file, notes, tags: [], assets: [] },
    },
  }),
)
const { page, delay, quit, errors } = await launch([file], path.relative(root, profile))
try {
  await page
    .locator('.paper.read mark')
    .nth(count - 1)
    .waitFor({ timeout: 10000 })
  await page.keyboard.press('Control+e')
  const writer = page.locator('.writer')
  await writer.waitFor()
  await page
    .locator('.paper.edit mark')
    .nth(count - 1)
    .waitFor({ timeout: 10000 })
  await delay(180)
  await page.evaluate(() => {
    window.log = []
    const input = document.querySelector('.writer'),
      preview = document.querySelector('.paper.edit')
    const tail = document.querySelector('.mirror span').lastChild
    const suffix = tail.data
    const highlight = preview.querySelector('mark')
    window.retained = () => ({
      mirror: tail.isConnected && tail.data === suffix,
      mark: highlight.isConnected,
    })
    input.addEventListener(
      'beforeinput',
      () => {
        const t = performance.now()
        const observer = new MutationObserver(() => {
          if (!preview.querySelector('mark') || preview.textContent.trimEnd() !== input.value) return
          observer.disconnect()
          const updated = Math.round(performance.now() - t)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.log.push([updated, Math.round(performance.now() - t)])
            }),
          )
        })
        observer.observe(preview, { childList: true, characterData: true, subtree: true })
      },
      true,
    )
  })
  let changes = 0
  for (const prefix of ['前言', '杭州', '序', '杭州', '附', '杭州']) {
    await writer.evaluate((el) => {
      el.focus()
      el.setSelectionRange(0, 0)
    })
    await page.keyboard.insertText(prefix)
    await page.waitForFunction((n) => window.log.length >= n, ++changes, { timeout: 10000 })
    const marks = await page
      .locator('.paper.edit p')
      .first()
      .evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const matches = new Map()
        let offset = 0
        while (walker.nextNode()) {
          const node = walker.currentNode,
            id = node.parentElement.closest('mark')?.dataset.note
          if (id) {
            let match = matches.get(id)
            if (!match) {
              match = { id, start: offset, content: '' }
              matches.set(id, match)
            }
            if (match.start + match.content.length !== offset) throw Error('discontiguous single-word mark')
            match.content += node.data
          }
          offset += node.length
        }
        const plain = el.textContent
        return [...matches.values()].map(({ id, start, content }) => [
          id,
          plain.slice(start - 12, start),
          content,
        ])
      })
    assert.equal(marks.length, count)
    for (const [id, before, content] of marks) {
      assert.equal(content, word)
      assert(before.endsWith('站区 ' + id.slice(1) + '：'))
    }
    await delay(85)
  }
  console.log(
    'beforeinput to updated text and two frames ms',
    text.length,
    count,
    await page.evaluate(() => JSON.stringify(window.log)),
  )
  assert.deepEqual(await page.evaluate(() => window.retained()), { mirror: true, mark: true })
  await writer.focus()
  for (let i = 0; i < 6; i++) await page.keyboard.press('Control+z')
  assert.equal((await writer.inputValue()) === text, true)
  const index = text.indexOf('站区 800：杭州') + '站区 800：杭'.length
  await writer.evaluate((el, at) => el.setSelectionRange(at, at), index)
  await page.keyboard.insertText('读')
  const marks = page.locator('.paper.edit mark')
  const edited = page.locator('mark[data-note="n800"]')
  assert.equal(await edited.textContent(), '杭读州', 'edited quote stays on the chosen occurrence')
  assert.equal(
    await edited.evaluate((el) => {
      const range = new Range()
      range.selectNodeContents(el.closest('p'))
      range.setEndBefore(el)
      return range.toString().slice(-7)
    }),
    '站区 800：',
  )
  assert.equal(await marks.count(), count)
  await page.keyboard.press('Control+z')
  assert.equal(await marks.count(), count)
  assert.equal(await page.locator('mark[data-note="n800"]').textContent(), word)
  await writer.evaluate((el) => el.setSelectionRange(0, 0))
  await page.keyboard.insertText('**前言** < & ')
  assert.equal(await page.locator('.paper.edit strong').textContent(), '前言')
  assert.equal(
    await page.locator('.paper.edit p').evaluate((el) => el.textContent.startsWith('前言 < & 站区 0')),
    true,
  )
  await page.keyboard.press('Control+z')
  assert.equal(await page.locator('.paper.edit strong').count(), 0)
  assert.equal((await writer.inputValue()) === text, true)
  await page.keyboard.press('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  assert.equal(fs.readFileSync(file, 'utf8') === text, true)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
