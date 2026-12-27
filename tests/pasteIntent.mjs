import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'paste-intent-')),
  file = path.join(dir, '键盘.md')
const original = '甲乙丙丁\n\n> > 引用'
fs.writeFileSync(file, original)
fs.copyFileSync('tests/sample.svg', path.join(dir, '花.svg'))
const { page, quit, delay, errors } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const failures = []
const verify = async (name, want) => {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  const value = fs.readFileSync(file, 'utf8')
  if (value !== want) {
    failures.push(name)
    console.log('FAIL', name, JSON.stringify(value))
  } else console.log('PASS', name)
}
const paste = async (text, html = '') => {
  await page.evaluate(
    ([text, html]) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', text)
      if (html) dt.setData('text/html', html)
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
      )
    },
    [text, html],
  )
  await delay(170)
}
const url = 'https://example.org/page?q=1'
const rich = '<span style="color:red"><strong>标题</strong>与<em>正文</em></span>'
try {
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  await page.waitForSelector('.live')
  await key('Control+Home')
  await key('ArrowRight')
  await key('ArrowRight')
  await key('Shift+ArrowLeft')
  await key('Shift+ArrowLeft')
  await key('x')
  await key('Control+z')
  assert.deepEqual(
    await page.evaluate(() => {
      const s = getSelection()
      return [s.toString(), s.anchorOffset > s.focusOffset]
    }),
    ['甲乙', true],
  )
  await key('Control+Home')
  await key('Shift+ArrowRight')
  await key('Shift+ArrowRight')
  await paste(url)
  await verify('link selection', original.replace('甲乙', '[甲乙](' + url + ')'))
  await key('Control+z')
  await key('Control+Home')
  await paste('标题与正文', rich)
  await verify('semantic HTML', '**标题**与*正文*' + original)
  await key('Control+z')
  for (const [name, value] of [
    ['inline logic', 'if (![1, 2].includes(n)) return'],
    ['several lines', 'if (![1, 2].includes(n)) {\n  return\n}'],
    ['literal image example', '把 `![花](花.svg)` 放在文末'],
    ['standalone picture', '![花](花.svg)'],
  ]) {
    await key('Control+Home')
    await key('ArrowRight')
    await paste(value)
    const text = name === 'standalone picture' ? '\n\n' + value + '\n\n' : value
    await verify(name, original.slice(0, 1) + text + original.slice(1))
    await key('Control+z')
  }
  await key('Control+/')
  await page.waitForSelector('.writer')
  await key('Control+Home')
  await paste('标题与正文', rich)
  await verify('source literal', '标题与正文' + original)
  await key('Control+z')
  await key('Control+End')
  await key('Enter')
  await verify('continue quote', original + '\n> > ')
  await key('Enter')
  await verify('exit one quote level', original + '\n> ')
  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
} finally {
  await quit()
}
