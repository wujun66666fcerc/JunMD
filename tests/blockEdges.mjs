import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const dir = fs.mkdtempSync(path.join(root, 'block-edges-'))
const file = path.join(dir, '块边缘.md')
const code = '~~~js\nconsole.log(1)\n~~~'
const math = '$$\nx^2\n$$'
const original = '开头\n' + code + '\n' + math + '\n末尾\n'
fs.writeFileSync(file, original.replaceAll('\n', '\r\n'))
const { page, quit, shot, delay, errors } = await launch([file], path.basename(dir) + '/profile')
const live = page.locator('.paper.live')
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(50)
}
const reset = async (value) => {
  await key('Control+/')
  await page.locator('.writer').fill(value)
  await key('Control+/')
  await key('Control+e')
  await live.waitFor()
}
async function save() {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state=saved]')
  const value = fs.readFileSync(file, 'utf8')
  assert.doesNotMatch(value, /\u200b|(?<!\r)\n/)
  return value.replaceAll('\r\n', '\n')
}
async function edge(selector, right, twice = false) {
  const b = await page
    .locator('.paper ' + selector)
    .first()
    .boundingBox()
  await page.mouse.click(right ? b.x + b.width + 5 : b.x - 5, b.y + b.height / 2, {
    clickCount: twice ? 2 : 1,
  })
  await delay(120)
}
const paste = async (text, html = '') => {
  await page.evaluate(
    ([text, html]) => {
      const clip = new DataTransfer()
      clip.setData('text/plain', text)
      if (html) clip.setData('text/html', html)
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }),
      )
    },
    [text, html],
  )
  await delay(130)
}
const caret = async (selector, right) => {
  const visible = await live
    .locator(selector)
    .first()
    .evaluate((el, right) => {
      const style = getComputedStyle(el, right ? '::after' : '::before')
      return getSelection().isCollapsed && style.content !== 'none' && parseFloat(style.width) >= 2
    }, right)
  assert.ok(visible, selector + (right ? ' 右侧' : ' 左侧'))
}
try {
  await page.waitForSelector('.paper.read')
  await edge('.codebox', false, true)
  await live.waitFor()
  const old = []
  for (const [selector, token] of [
    ['.codebox', code],
    ['.formula', math],
  ]) {
    await edge(selector, false)
    await page.keyboard.insertText('前')
    const value = await save()
    if (value !== original.replace(token, () => '前\n' + token)) old.push([selector, value])
    await key('Control+z')
  }
  await key('Control+End')
  const html = '<p>示例</p><pre><code>def add(a, b):\n    return a + b</code></pre><p>结束</p>'
  await paste('示例\ndef add(a, b):\n    return a + b\n结束', html)
  const result = await save()
  if (!result.includes('```python\ndef add')) old.push(['语言', result])
  await key('Control+z')
  assert.deepEqual(old, [])
  assert.equal(await save(), original)
  console.log('PASS code and formula edge input, mixed HTML language, undo')
  for (const [selector, token] of [
    ['.codebox', code],
    ['.formula', math],
  ]) {
    await edge(selector, true)
    await caret(selector, true)
    await shot('edge-' + selector.slice(1))
    await key('ArrowLeft')
    await caret(selector, false)
    await key('ArrowRight')
    await caret(selector, true)
    await key('Backspace')
    assert.equal(await save(), original.replace(token, ''))
    await key('Control+z')
    await caret(selector, true)
    await key('ArrowLeft')
    await key('Delete')
    assert.equal(await save(), original.replace(token, ''))
    await key('Control+z')
    await caret(selector, false)
    await key('Enter')
    await page.keyboard.insertText('新')
    assert.equal(
      await save(),
      original.replace(token, () => '新\n' + token),
    )
    await key('Control+z')
    await key('Control+z')
    await edge(selector, true)
    await key('Enter')
    await page.keyboard.insertText('新')
    assert.equal(
      await save(),
      original.replace(token, () => token + '\n新'),
    )
    await key('Control+z')
    await key('Control+z')
    await edge(selector, true)
    await paste('外侧')
    assert.equal(
      await save(),
      original.replace(token, () => token + '\n外侧'),
    )
    await key('Control+z')
    assert.equal(await save(), original)
  }
  console.log('PASS edge navigation, deletion, undo, Enter and paste')
  await key('Control+End')
  const sample =
    '<p>开头</p><pre><div><button>复制代码</button></div><code class="language-foo-bar"><span>print(1)</span></code></pre>' +
    '<pre><code>public class Demo {<br>\tint a;<br>}</code></pre><pre data-language="text"><code>print(2)</code></pre><p>收尾</p>'
  await paste('开头\nprint(1)\npublic class Demo {\n\tint a;\n}\nprint(2)\n收尾', sample)
  const content = await save()
  assert.ok(content.includes('```foo-bar\nprint(1)\n```'), content)
  assert.ok(content.includes('```java\npublic class Demo {\n\tint a;\n}\n```'), content)
  assert.ok(content.includes('```text\nprint(2)\n```'), content)
  assert.ok(!content.includes('复制代码'))
  await key('Control+z')
  await paste('示例\n~~~\nconsole.log(2)\n~~~\n\n```text\nprint(1)\n```\n结束')
  assert.equal(await save(), original + '示例\n~~~js\nconsole.log(2)\n~~~\n\n```text\nprint(1)\n```\n结束')
  await key('Control+z')
  assert.equal(await save(), original)
  console.log('PASS multiple rich and Markdown fences, tabs, explicit language and custom labels')
  await live.locator('p').first().click()
  await key('End')
  for (const [selector, right] of [
    ['.codebox', false],
    ['.codebox', true],
    ['.formula', false],
    ['.formula', true],
  ]) {
    await key('ArrowRight')
    await caret(selector, right)
  }
  await key('ArrowRight')
  await page.keyboard.insertText('甲')
  assert.equal(await save(), original.replace('末尾', '甲末尾'))
  await key('Control+z')
  await key('Backspace')
  await caret('.formula', true)
  assert.equal(await save(), original)
  console.log('PASS crossing adjacent objects preserves delimiters')
  await reset('')
  await paste('说明\nprint("ok")', '<p>说明</p><pre><code>print("ok")</code></pre>')
  const pasted = '说明\n\n```python\nprint("ok")\n```'
  assert.equal(await save(), pasted)
  await caret('.codebox', true)
  await key('ArrowRight')
  assert.ok(await page.evaluate(() => !!getSelection().focusNode?.parentElement?.closest('.afterBlock')))
  await key('Backspace')
  await caret('.codebox', true)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'shou', selectionStart: 4, selectionEnd: 4 })
  await cdp.send('Input.insertText', { text: '收' })
  assert.equal(await save(), pasted + '\n收')
  await key('Control+z')
  await caret('.codebox', true)
  await key('Control+z')
  assert.equal(await save(), '')
  await paste('示例\n````text\n```\nprint(1)\n```\n````\n~~~\nconsole.log(1)')
  assert.equal(await save(), '示例\n````text\n```\nprint(1)\n```\n````\n~~~\nconsole.log(1)')
  assert.equal(await live.locator('.blockEdge').count(), 2)
  await key('Control+z')
  await paste('示例', '<pre><code data-language="bad&amp;name">print(1)\n  ```\n</code></pre>')
  assert.equal(await save(), '````python\nprint(1)\n  ```\n````')
  await key('Control+z')
  await paste(
    'C++\nint n;\n\nn++;',
    '<pre><div><span>C++</span><button>复制</button></div><div class="cm-content"><div class="cm-line">int n;</div><div class="cm-line"><br></div><div class="cm-line">n++;</div></div></pre>',
  )
  assert.equal(await save(), '```cpp\nint n;\n\nn++;\n```')
  await key('Control+z')
  await paste(
    '甲\t乙\nA|B\tC\nprint(1)',
    '<table><tr><th>甲</th><th>乙</th></tr><tr><td>A|B</td><td>C</td></tr></table><pre><code>print(1)</code></pre>',
  )
  assert.equal(await save(), '| 甲 | 乙 |\n| --- | --- |\n| A\\|B | C |\n\n```python\nprint(1)\n```')
  await key('Control+z')
  await reset('    first')
  await edge('.codebox', false)
  await key('Enter')
  await page.keyboard.insertText('段落')
  assert.equal(await save(), '段落\n\n    first')
  assert.equal(await live.locator('.codebox').count(), 1)
  await reset(code)
  await edge('.codebox', false)
  await key('Control+Shift+k')
  await page.keyboard.insertText('上方')
  assert.equal(await save(), '~~~\n上方\n~~~\n' + code)
  await reset('~~~js\n' + 'console.log(123)\n'.repeat(200) + '~~~')
  const view = live.locator('..')
  await delay(350)
  await live.locator('pre').evaluate((el) => getSelection().selectAllChildren(el))
  await view.evaluate((el) => {
    el.scrollTop = 1800
  })
  await page.waitForFunction(() => document.querySelector('.live').parentElement.scrollTop === 1800)
  const box = await live.locator('.codebox').boundingBox()
  const viewBox = await view.boundingBox()
  const top = await view.evaluate((el) => el.scrollTop)
  const x = box.x + box.width + 5,
    y = viewBox.y + viewBox.height / 2
  await page.evaluate(() => {
    document.addEventListener(
      'click',
      (event) => {
        window.edgeHit = [event.clientX, event.clientY, event.target.className, event.detail]
      },
      { capture: true, once: true },
    )
  })
  await page.mouse.move(x, y)
  await delay(250)
  await page.mouse.click(x, y)
  await shot('edge-tall')
  assert.ok(
    await live.locator('.codebox.edgeAfter').count(),
    JSON.stringify(
      await page.evaluate(() => [
        window.edgeHit,
        document.querySelector('.live')?.parentElement.scrollTop,
        getSelection().focusNode?.parentElement?.className,
        document.activeElement?.className,
        document.querySelector('.codebox')?.getBoundingClientRect(),
      ]),
    ),
  )
  await caret('.codebox', true)
  assert.ok(Math.abs((await view.evaluate((el) => el.scrollTop)) - top) < 3)
  const line = await live
    .locator('.codebox')
    .evaluate((el) => el.getBoundingClientRect().top + parseFloat(getComputedStyle(el, '::after').top))
  assert.ok(line > viewBox.y && line < viewBox.y + viewBox.height)
  console.log('PASS code toolbar, indented block, quick insertion and tall block caret')
  // The next physical line can be in a different rendering group.
  const journey = Array.from({ length: 320 }, (_, i) => '第' + i + '站')
  journey[127] = code
  journey[191] = '| 甲 | 乙 |\n|---|---|\n| 一 | 二 |'
  journey[256] = math
  journey[287] = '地名 | 天气\n---|---\n山顶 | 晴'
  const distant = journey.map((s, i) => (i === 0 ? '' : i === 128 || i === 256 ? '\n' : '\n\n') + s).join('')
  await reset(distant)
  for (const [i, home, arrow, remove, token] of [
    [128, 'Home', 'ArrowLeft', 'Backspace', code],
    [255, 'End', 'ArrowRight', 'Delete', math],
  ]) {
    const at = live.locator('p').filter({ hasText: journey[i] })
    await at.evaluate((p) => p.scrollIntoView({ block: 'center' }))
    await at.click()
    await key(home)
    await key(arrow)
    await key(remove)
    assert.equal(await save(), distant.replace(token, ''))
    await key('Control+z')
    assert.equal(await save(), distant)
  }
  // At the start of prose, Backspace must not turn the following
  // paragraph into part of a table, even without a closing pipe.
  for (const [i, word, action] of [
    [192, '二', 'Backspace'],
    [288, '晴', 'Control+Backspace'],
  ]) {
    const p = live.getByText(journey[i], { exact: true })
    await p.click()
    await key('Home')
    await key(action)
    assert.equal(await save(), distant)
    await page.keyboard.insertText('风')
    assert.equal(await save(), distant.replace(word, word + '风'))
    await key('Control+z')
    assert.equal(await save(), distant)
  }
  await reset('')
  await key('Control+/')
  await paste('~~~\nprint(1)\n~~~', html)
  assert.equal(await save(), '~~~\nprint(1)\n~~~')
  assert.deepEqual(errors, [])
  console.log('PASS blank document, EOF, IME, nested literals, malformed hints and raw Markdown')
} finally {
  await quit()
}
