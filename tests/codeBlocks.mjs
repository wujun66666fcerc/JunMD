import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.join(root, 'codeblocks-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '代码排版.md')
const js = 'function f(x){return {alpha:x,beta:[1,2]}}'
const long =
  '第 1 条　这是普通说明文字。'.repeat(26) +
  '\nhttp://localhost/' +
  'W'.repeat(425) +
  '\n' +
  ' '.repeat(300) +
  '\t末尾'
const doc = [
  '# 代码排版',
  '~~~js title="test"\n' + js + '\n~~~',
  '~~~text\n' + long + '\n~~~',
  '    ' + 'w'.repeat(245),
  '> ~~~js\n> const same=42\n> ~~~',
  '~~~' + 'x'.repeat(200) + '\nunknown\n~~~',
  '~~~json\n{"answer":[true,  1]}\n~~~',
  '~~~js\nconst = ;\n~~~',
  '~~~ts\nconst num:number=3\n~~~',
  '~~~css\n.a{color:red;}\n~~~',
  '~~~yaml\nitem:     2\n~~~',
  '~~~html\n<div   class = "hello" ><h1>hi</h1></div>\n~~~',
  '~~~js\nconst incomplete=0',
].join('\n\n')
fs.writeFileSync(file, doc)
const app = await launch([file], profile)
const { page, delay, quit, shot, errors } = app
const boxes = page.locator('.codebox')
const grip = boxes.first().locator('.codeGrip')
const zoom = async () => Number(await grip.getAttribute('aria-valuenow'))
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(100)
}
const fit = async () => {
  const issues = await page
    .locator('.codebox,.codebox pre,.codebox .mdLiteral,.codeBar')
    .evaluateAll((items) =>
      items
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 ||
            el.scrollHeight > el.clientHeight + 1 ||
            ['scroll', 'auto'].includes(getComputedStyle(el).overflowX),
        )
        .map((el) => [el.className, el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight]),
    )
  assert.deepEqual(issues, [])
}
const drag = async (dx, dy, cancel = false) => {
  await grip.scrollIntoViewIfNeeded()
  const { x, y, width, height } = await grip.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 6 })
  await delay(60)
  const during = await zoom()
  if (cancel) await key('Escape')
  await page.mouse.up()
  await delay(50)
  return during
}
const copy = boxes.nth(1).locator('[data-act=code]')
const format = (i) => boxes.nth(i).locator('[data-act=formatCode]')
const jsText = () => boxes.first().locator('code').textContent()
try {
  await page.waitForSelector('.paper.read pre')
  assert.equal(await boxes.count(), 12)
  await fit()
  assert.equal(await page.locator('[data-act=wrap]').count(), 0)
  assert.deepEqual(
    await page.locator('[data-act=formatCode]').evaluateAll((bs) => bs.map((b) => b.dataset.parser)),
    ['babel', 'json', 'babel', 'typescript', 'css', 'yaml', 'html'],
  )
  assert.equal(await boxes.nth(1).locator('code').textContent(), long)
  assert.equal(
    await page.evaluate(() =>
      performance.getEntriesByType('resource').some((x) => x.name.includes('formatWorker')),
    ),
    false,
  )
  console.log(
    'PASS wrap long CJK, URLs, tabs and spaces, indented, quoted and unclosed fences, select safe languages',
  )
  await page.evaluate(() => {
    const post = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (d) => {
      if (d.op !== 'copy') return post(d)
      window.last = d.text
      const error = window.copyError
      setTimeout(
        () =>
          chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { id: d.id, error, result: true } }),
          ),
        120,
      )
    }
  })
  await copy.click()
  assert.equal(await copy.getAttribute('data-copied'), null)
  await page.waitForSelector('[data-copied]')
  assert.equal(await page.evaluate(() => window.last), long)
  assert.equal(await page.locator('.toast').count(), 0)
  await shot('code-copied')
  await page.waitForSelector('[data-copied]', { state: 'detached' })
  await page.evaluate(() => (window.copyError = '剪贴板暂时不可写'))
  await copy.click()
  await page.waitForSelector('.toast')
  assert.equal(await copy.getAttribute('data-copied'), null)
  console.log(
    'PASS clipboard completion, timed checkmark, exact unwrapped content and failure without false success',
  )
  const original = await boxes.first().boundingBox()
  for (const key of ['ArrowUp', 'ArrowDown']) {
    for (let i = 0; i < 22; i++) await grip.press(key)
    assert.equal(await zoom(), key === 'ArrowUp' ? 200 : 90)
    await fit()
  }
  await grip.press('Home')
  assert.ok((await drag(-110, -24)) < 100)
  const reduced = await zoom()
  assert.ok((await boxes.first().boundingBox()).width < original.width)
  assert.ok((await drag(115, 92, true)) > reduced)
  assert.equal(await zoom(), reduced)
  await grip.dblclick()
  assert.equal(await zoom(), 100)
  assert.ok((await drag(92, 88)) > 100)
  const wider = await boxes.first().boundingBox()
  assert.ok(Math.abs(wider.width - original.width) < 1)
  await fit()
  await grip.press('ArrowRight')
  await fit()
  const enlarged = await zoom()
  assert.ok(enlarged > 100)
  assert.equal(fs.readFileSync(file, 'utf8'), doc)
  console.log(
    'PASS continuous drag, cancel, double-click reset, stay in text column and keyboard zoom',
    reduced,
    enlarged,
  )
  await format(0).click()
  await page.waitForSelector('.paper.live')
  assert.match(await jsText(), /function f\(x\) \{\n  return/)
  await fit()
  assert.equal(await zoom(), enlarged)
  await key('Control+z')
  assert.equal(await jsText(), js)
  await key('Control+y')
  assert.match(await jsText(), /function f\(x\) \{\n  return/)
  await key('Control+z')
  await page.evaluate(() => (window.copyError = undefined))
  for (const [i, expected] of [
    [2, 'w'.repeat(245)],
    [3, 'const same=42'],
  ]) {
    const button = boxes.nth(i).locator('[data-act=code]')
    await button.click()
    await boxes.nth(i).locator('[data-copied]').waitFor()
    assert.equal(await page.evaluate(() => window.last), expected)
  }
  console.log('PASS quoted and indented code copies contain no container prefixes or closing fences')
  await format(6).click()
  await page.getByText(/请检查代码语法/).waitFor()
  assert.equal(await boxes.nth(6).locator('code').textContent(), 'const = ;')
  console.log('PASS explicit formatting enters live edit, undo/redo and invalid-syntax preservation')
  for (const i of [5, 7, 8, 9, 10]) {
    const before = await boxes.nth(i).locator('code').textContent()
    await format(i).click()
    await page.waitForFunction(
      ([i, before]) => document.querySelectorAll('.codebox')[i].querySelector('code').textContent !== before,
      [i, before],
    )
    await key('Control+z')
    assert.equal(await boxes.nth(i).locator('code').textContent(), before)
  }
  console.log('PASS local JSON, TypeScript, CSS, YAML, HTML formatters and undo')
  await page.evaluate(() => {
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      postMessage(...args) {
        setTimeout(() => super.postMessage(...args), 320)
      }
    }
  })
  await boxes.first().locator('code').click()
  await format(0).click()
  await page.keyboard.insertText('Z')
  await delay(670)
  assert.equal((await jsText()).replace('Z', ''), js)
  assert.ok((await jsText()).includes('Z'))
  await key('Control+z')
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await key('Control+e')
  await page.waitForSelector('.paper.edit:not(.live)')
  await fit()
  assert.equal(await zoom(), enlarged)
  await format(0).click()
  await page.waitForFunction(() => document.querySelector('.codebox code').textContent.includes('  return'))
  await key('Control+z')
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await delay(550)
  assert.equal(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), doc)
  assert.deepEqual(errors, [])
  console.log(
    'PASS competing input beats late format, narrow comparison pane, format undo preserves complete original document',
  )
} catch (error) {
  await shot('code-failure')
  console.error(await page.locator('.toast').allTextContents())
  throw error
} finally {
  await quit()
}
const reopened = await launch([file], profile)
try {
  await reopened.page.waitForSelector('.paper.read pre')
  assert.ok(Number(await reopened.page.locator('.codeGrip').first().getAttribute('aria-valuenow')) > 100)
  assert.equal(await reopened.page.locator('.codeGrip').nth(1).getAttribute('aria-valuenow'), '100')
  console.log('PASS per-block zoom survives restart outside Markdown')
} finally {
  await reopened.quit()
}
