import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'link-edges-'))
const file = path.join(dir, '路标.md')
const cases = [
  ['去看!', '去看\\!'],
  ['去看\\', '去看\\\\'],
  ['去看\\!', '去看\\!'],
  ['去看\\\\', '去看\\\\'],
  ['去看\\\\!', '去看\\\\\\!'],
  ['去看！！', '去看！！'],
]
const label = '书店'
const original = cases.map(([left]) => left + label + '吧').join('\r\n\r\n') + '\r\n\r\n## 书架\r\n'
const bytes = (s) => Buffer.from('\ufeff' + s)
fs.writeFileSync(file, bytes(original))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/work')
const live = page.locator('.paper.live')
const key = (k) => page.keyboard.press(k)
async function save() {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  return fs.readFileSync(file)
}
const url = 'http://127.0.0.1:1/walk(2)'
const issues = []
try {
  page.setDefaultTimeout(3500)
  await page.waitForSelector('.paper.read h2')
  const paragraphs = page.locator('.paper.read p')
  const visible = await paragraphs.allTextContents()
  await key('Control+e')
  await key('Control+Home')
  for (const action of ['paste', 'internal']) {
    for (const [index, [left, escaped]] of cases.entries()) {
      const p = live.locator('p').nth(index)
      await p.evaluate((el, word) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let n
        while ((n = walker.nextNode())) {
          const at = n.data.indexOf(word)
          if (at < 0) continue
          getSelection().setBaseAndExtent(n, at + word.length, n, at)
          return
        }
        throw Error('missing selection')
      }, label)
      if (action === 'paste') {
        await live.evaluate((el, url) => {
          const data = new DataTransfer()
          data.setData('text/plain', url)
          el.dispatchEvent(
            new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
          )
        }, url)
      } else {
        await key('Control+k')
        await page.locator('dialog input').fill('书架')
        await key('Enter')
      }
      const dest = action === 'paste' ? '<' + url + '>' : '#' + encodeURIComponent('书架')
      const updated = original.replace(left + label, escaped + '[' + label + '](' + dest + ')')
      const disk = await save()
      const info = await p.evaluate((el) => [
        el.querySelectorAll('a[data-href]').length,
        el.querySelectorAll('img').length,
      ])
      if (process.argv.includes('--shots') && index === 0) await shot('link-edge-' + action)
      if (!disk.equals(bytes(updated)) || info.join() !== '1,0') {
        issues.push([action, left, info, disk.toString('utf8').split('\r\n\r\n')[index]])
      }
      await key('Control+z')
      const undo = await live.evaluate((el) => {
        const s = getSelection()
        return [document.activeElement === el, s.toString(), s.anchorOffset > s.focusOffset]
      })
      if (undo.join() !== 'true,书店,true') issues.push([action, left, 'undo', undo])
      assert((await save()).equals(bytes(original)))
      await key('Control+Home')
    }
  }
  assert.deepEqual(issues, [])
  await key('Control+/')
  const writer = page.locator('.writer')
  await writer.focus()
  let expected = original
  for (const [left, escaped] of cases.toReversed()) {
    const from = expected.replaceAll('\r', '').indexOf(left + label) + left.length
    await writer.evaluate((el, [a, b]) => el.setSelectionRange(a, b, 'backward'), [from, from + label.length])
    await key('Control+k')
    await page.locator('dialog input').fill('书架')
    await key('Enter')
    expected = expected.replace(
      left + label,
      escaped + '[' + label + '](#' + encodeURIComponent('书架') + ')',
    )
    assert.equal(await writer.inputValue(), expected.replaceAll('\r', ''))
  }
  assert((await save()).equals(bytes(expected)))
  await key('Control+/')
  await page.waitForSelector('.paper.read h2')
  if (process.argv.includes('--shots')) await shot('link-edge-read')
  assert.deepEqual(await paragraphs.allTextContents(), visible)
  assert.deepEqual(
    await paragraphs.locator('a[data-href]').allTextContents(),
    cases.map(() => label),
  )
  assert.deepEqual(errors, [])
  console.log('PASS inserted links after punctuation, original bytes and backward selection on undo')
} finally {
  await quit()
}
