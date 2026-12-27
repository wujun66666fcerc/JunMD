import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { requireClipboardBackup } from './qaRuntime.mjs'

const real = process.argv.includes('--clipboard')
if (real) requireClipboardBackup(import.meta.url)
const dir = fs.mkdtempSync(path.join(root, 'language-'))
const file = path.join(dir, '代码语言.md')
const src = '# 实验记录\n\n新段落\n\n~~~js title="demo"\nconsole.log(42)\n~~~\n\n~~~\n~~~\n\n结束'
fs.writeFileSync(file, src)
const { page, delay, shot, errors, quit, rpc } = await launch([file], path.basename(dir) + '/profile')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(95)
}
const pick = page.getByRole('combobox', { name: '代码语言' })
const boxes = page.locator('.codebox')
const body = (i) => boxes.nth(i).locator('pre code')
const language = (i) => boxes.nth(i).locator('.languageToggle')
const header = (i) => boxes.nth(i).locator('.codeBar [data-run]')
const paste = (text) =>
  page.evaluate((text) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', text)
    dt.setData('text/html', '<img src="https://example.invalid/a.png">')
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  }, text)
const saved = async () => {
  await key('Control+s')
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  return fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
}
try {
  await language(0).click()
  await pick.fill('j')
  const list = await page.getByRole('option').allTextContents()
  assert.ok(list[0].startsWith('JavaScript') && list[1] === 'Java', list.toString())
  await shot('language')
  await key('Escape')
  assert.equal(await page.locator('.paper.read').count(), 1)
  assert.equal(await pick.count(), 0)
  await language(0).click()
  await pick.fill('j')
  await key('ArrowDown')
  await key('Enter')
  await header(0).waitFor()
  assert.equal(await header(0).textContent(), '~~~java title="demo"')
  assert.equal(await saved(), src.replace('~~~js', '~~~java'))
  await key('Control+z')
  assert.equal(await saved(), src)
  console.log(
    'PASS language popup, Escape, j → JavaScript/Java, keyboard commit, fence metadata, save and undo',
  )
  await page.locator('.paper p').first().click()
  await page.getByRole('button', { name: '插入内容' }).click()
  await page.getByRole('button', { name: '代码块', exact: true }).click()
  await delay(130)
  assert.equal(await boxes.count(), 3)
  const py = 'def square(x):\r\n    return x*x  # ![x](<a.png>)'
  if (real) {
    await rpc('copy', { text: py })
    await key('Control+v')
  } else await paste(py)
  await delay(130)
  assert.equal(await header(0).textContent(), '~~~python')
  assert.equal(await body(0).textContent(), py.replace('\r\n', '\n'))
  await key('Control+z')
  assert.equal(await header(0).textContent(), '~~~')
  await paste('普通说明文字\nhttps://example.org/a.png')
  await delay(90)
  assert.equal(await header(0).textContent(), '~~~text')
  assert.equal(await page.locator('.photo').count(), 0)
  await key('Control+z')
  await language(0).click()
  await pick.fill('js')
  await page.getByRole('option').first().click()
  await delay(90)
  await paste('print(42)')
  await delay(90)
  assert.equal(await header(0).textContent(), '~~~js')
  assert.equal(await body(0).textContent(), 'print(42)')
  console.log('PASS insert code from +, literal paste, automatic language, text fallback and manual override')
  await language(0).click()
  await pick.fill('custom-lang')
  await key('Enter')
  assert.equal(await header(0).textContent(), '~~~custom-lang')
  await boxes.nth(2).locator('pre').click()
  await page.keyboard.insertText('hello')
  await delay(100)
  assert.equal(await body(2).textContent(), 'hello')
  assert.equal(await boxes.count(), 3)
  await key('Control+z')
  await language(2).click()
  await pick.fill('json')
  await key('Enter')
  await paste('{"data":12}')
  await delay(110)
  assert.equal(await body(2).textContent(), '{"data":12}')
  assert.ok((await saved()).includes('~~~json\n{"data":12}\n~~~\n\n结束'))
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await language(1).click()
  await pick.fill('ts')
  await key('Enter')
  const writer = page.locator('.writer')
  await writer.waitFor()
  assert.ok((await writer.inputValue()).includes('~~~ts title="demo"'))
  await key('Control+z')
  assert.ok((await writer.inputValue()).includes('~~~js title="demo"'))
  console.log('PASS comparison mode language choice, source focus and undo')
  assert.deepEqual(errors, [])
  console.log('PASS custom language and typing into adjacent empty fences')
} catch (e) {
  console.log(
    await page.evaluate(() => [
      document.activeElement.className,
      document.querySelector('.paper').innerText.slice(0, 500),
      getSelection()?.focusNode?.parentElement?.outerHTML.slice(0, 200),
    ]),
  )
  await shot('language-failure')
  throw e
} finally {
  await quit()
}
