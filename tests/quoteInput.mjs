import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'quote-input-'))
const file = path.join(dir, '引用和图片.md')
const picture = '![图](<图.svg>)'
const original =
  '> 1. 第一项\n>\n> 2. 第二项\n>\n> 引用正文\n> \n> > 嵌套引用\n\n- > 列表内引用\n\n普通文字\n\n' +
  picture +
  '\n'
const bytes = (s) => '\ufeff' + s.replaceAll('\n', '\r\n')
fs.writeFileSync(file, bytes(original))
fs.writeFileSync(
  path.join(dir, '图.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="125" height="54"><rect width="100%" height="100%" fill="#678"/></svg>',
)
const { page, quit, shot, errors } = await launch([file], path.basename(dir) + '/data')
const key = (k) => page.keyboard.press(k)
const type = (s) => page.keyboard.insertText(s)
const quote = page.locator('.live blockquote').first()
async function check(expected) {
  await key('Control+s')
  await page.waitForSelector('.filename[data-save-state="saved"]')
  assert.equal(fs.readFileSync(file, 'utf8'), bytes(expected))
}
async function undo() {
  await key('Control+z')
  await check(original)
}
async function place(word) {
  await page.locator('.live [data-run]').filter({ hasText: word }).first().click()
  await key('End')
}
const pin = page.getByRole('button', { name: '插入内容', exact: true })
const timings = []
async function add(name) {
  const start = performance.now()
  await pin.click()
  await page.locator('.blocks').getByRole('button', { name, exact: true }).click()
  timings.push(Math.round(performance.now() - start))
}
async function paste(text, html = '') {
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
}
try {
  await page.waitForSelector('.paper.read')
  await page.getByRole('button', { name: '设置中心', exact: true }).first().click()
  await page.getByLabel('自动补全括号').check()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await key('Control+e')
  await quote.waitFor()
  await quote.locator('[data-blank]').last().click()
  await add('代码块')
  assert(await page.evaluate(() => !!getSelection().focusNode.parentElement.closest('blockquote pre')))
  await type('let n = 1')
  await key('Enter')
  await type('n++')
  const insertedCode = '> ~~~\n> let n = 1\n> n++\n> ~~~\n'
  await check(original.replace('> \n', insertedCode))
  assert.deepEqual(await quote.locator('.mdFence [data-run]').allTextContents(), ['~~~', '~~~'])
  await key('Control+a')
  assert.equal(await page.evaluate(() => getSelection().toString()), 'let n = 1\nn++')
  await quote.locator('.codeBar [data-run]').click()
  await key('End')
  await type('js')
  await check(original.replace('> \n', insertedCode.replace('~~~', '~~~js')))
  await key('Control+z')
  await quote.locator('.codebox .mdFence').last().click()
  await key('End')
  await key('Enter')
  await type('续写')
  await check(original.replace('> \n', insertedCode + '> 续写\n'))
  await shot('quote-plus')
  for (let i = 0; i < 5; i++) await key('Control+z')
  await undo()
  await place('第二项')
  await pin.click()
  const plus = await pin.boundingBox()
  const bounds = await quote.boundingBox()
  assert.ok(plus.x + plus.width <= bounds.x)
  await shot('quote-plus-menu')
  await key('Escape')
  await place('第二项')
  await key('Enter')
  await add('代码块')
  await type('下一项')
  await check(original.replace('第二项', '第二项\n> 3. ~~~\n>    下一项\n>    ~~~'))
  await key('Control+z')
  await key('Control+z')
  await undo()
  await place('引用正文')
  await add('表格')
  await quote.locator('.mdLiteral').waitFor()
  await type('单元')
  await check(
    original.replace('引用正文', '引用正文\n> | 单元 | 标题 | 标题 |\n> | --- | --- | --- |\n> |  |  |  |'),
  )
  await key('Control+z')
  await undo()
  await place('引用正文')
  await add('分隔线')
  await quote.locator('hr').waitFor()
  await undo()
  for (const [word, prefix, selector] of [
    ['第二项', '>    ', 'blockquote li'],
    ['引用正文', '> ', 'blockquote'],
    ['嵌套引用', '> > ', 'blockquote blockquote'],
    ['列表内引用', '  > ', 'li blockquote'],
  ]) {
    await place(word)
    await key('ArrowLeft')
    await add('代码块')
    await page.locator('.live ' + selector + ' pre').waitFor()
    await type('a()')
    await check(original.replace(word, word + '\n' + prefix + '~~~\n' + prefix + 'a()\n' + prefix + '~~~'))
    await key('Control+z')
    await undo()
    await place(word)
    await add('公式')
    assert.equal(await page.evaluate(() => getSelection().toString()), 'x^2')
    await type('a+b')
    await check(original.replace(word, () => word + '\n' + prefix + '$$a+b$$'))
    await key('End')
    await key('Enter')
    await type('公式后')
    await check(original.replace(word, () => word + '\n' + prefix + '$$a+b$$\n' + prefix + '公式后'))
    await page.locator('.live ' + selector + ' .formula .katex').waitFor()
    if (word === '第二项') await shot('quote-plus-formula')
    for (let i = 0; i < 3; i++) await key('Control+z')
    await undo()
  }
  await quote.locator('[data-blank]').last().click()
  await add('公式')
  await type('x+y')
  await check(original.replace('> \n', () => '> $$x+y$$\n'))
  await key('Control+z')
  await undo()
  await place('第二项')
  await key('Control+Shift+k')
  await check(original.replace('第二项', '第二项\n>    ~~~\n>    \n>    ~~~'))
  await undo()
  await place('嵌套引用')
  await key('Control+Shift+m')
  await check(original.replace('嵌套引用', () => '嵌套引用\n> > $$x^2$$'))
  await undo()
  await quote.locator('[data-blank]').last().click({ button: 'right' })
  await page.locator('.menu button').filter({ hasText: '插入代码块' }).click()
  await check(original.replace('> \n', '> ~~~\n> \n> ~~~\n'))
  await undo()
  await page.evaluate(
    (picture) => {
      const send = chrome.webview.postMessage.bind(chrome.webview)
      window.picturePaths = [picture]
      chrome.webview.postMessage = (m) => {
        if (m.op !== 'choose') return send(m)
        if (!m.images || !m.many) throw Error('Expected the image picker')
        chrome.webview.dispatchEvent(
          new MessageEvent('message', { data: { id: m.id, result: window.picturePaths } }),
        )
      }
    },
    path.join(dir, '图.svg'),
  )
  for (const word of ['引用正文', '第二项', '嵌套引用', '']) {
    if (word) await place(word)
    else await quote.locator('[data-blank]').last().click()
    await add('图片')
    await page.waitForFunction(() => document.querySelector('.live blockquote img')?.naturalWidth > 0)
    const prefix = !word ? '' : word === '嵌套引用' ? '\n> > ' : word === '第二项' ? '\n>    ' : '\n> '
    const pic = '![图.svg](<图.svg>)'
    await check(
      word ? original.replace(word, word + prefix + pic) : original.replace('> \n', '> ' + pic + '\n'),
    )
    if (word === '第二项') await shot('quote-plus-image')
    await undo()
  }
  await page.evaluate(() => (window.picturePaths = []))
  await place('引用正文')
  await add('图片')
  await check(original)
  console.log('PASS actual plus clicks, shortcuts, right click, quoted code, formula and images, ms', timings)
  await key('Control+z')
  await undo()
  const cdp = await page.context().newCDPSession(page)
  const start = performance.now()
  for (const word of ['第二项', '引用正文', '嵌套引用', '普通文字']) {
    await place(word)
    await key('ArrowLeft')
    await type('（')
    await check(original.replace(word, word.slice(0, -1) + '（）' + word.at(-1)))
    await key('Backspace')
    await check(original)
    await cdp.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
    await cdp.send('Input.insertText', { text: '【' })
    await type('】')
    await check(original.replace(word, word.slice(0, -1) + '【】' + word.at(-1)))
    await undo()
  }
  console.log(
    'PASS inline pairs, IME, skipping, Backspace and undo, ms',
    Math.round(performance.now() - start),
  )
  await quote.locator('[data-blank]').last().click()
  await paste(picture)
  await quote.locator('.photo img').waitFor()
  await check(original.replace('> \n', '> ' + picture + '\n'))
  await page.waitForFunction(() => document.querySelector('.live blockquote .photo img')?.naturalWidth > 0)
  await key('Enter')
  await type('3')
  await key('Space')
  await quote.locator('ol[start="3"]').waitFor()
  await check(original.replace('> \n', '> ' + picture + '\n>\n> 3. \n'))
  await key('Control+z')
  await key('Control+z')
  await key('Control+z')
  await undo()
  await place('引用正文')
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await paste('', '<img alt="位图" src="data:image/png;base64,' + png + '">')
  await page.waitForFunction(() => document.querySelector('.live blockquote .photo img')?.naturalWidth === 1)
  const src = await quote.locator('.photo').getAttribute('data-src')
  await check(original.replace('引用正文', '引用正文\n> ![位图](<' + src + '>)'))
  await undo()
  await place('引用正文')
  await key('ArrowLeft')
  await paste(picture)
  await quote.locator('.photo img').waitFor()
  await check(original.replace('引用正文', '引用正\n> ' + picture + '\n> 文'))
  await undo()
  await place('嵌套引用')
  await paste('甲\r\n\r\n乙')
  await quote.locator('blockquote').getByText('乙', { exact: true }).waitFor()
  await check(original.replace('嵌套引用', '嵌套引用甲\n> > \n> > 乙'))
  await undo()
  const code = 'const a = 1;\n\n  console.log(a);'
  await place('第二项')
  await paste('~~~js\n' + code + '\n~~~')
  await quote.locator('li .codebox').waitFor()
  const inserted = original.replace(
    '第二项',
    '第二项\n>    ~~~js\n>    const a = 1;\n>    \n>      console.log(a);\n>    ~~~\n>    ',
  )
  await check(inserted)
  await type('继续')
  await check(inserted.replace('~~~\n>    \n', '~~~\n>    继续\n'))
  await key('Control+z')
  const rows = quote.locator('li .nestedCode [data-run]')
  assert.deepEqual(await rows.allTextContents(), ['const a = 1;', '\u200b', '  console.log(a);'])
  const head = () => rows.first().evaluate((el) => getSelection().collapse(el.firstChild, 0))
  await head()
  await key('Backspace')
  await check(inserted)
  await type('（')
  await check(inserted.replace('const a', '（const a'))
  await key('Control+z')
  await head()
  await paste('if (a) {\n  run();\n}\n')
  await check(inserted.replace('const a', 'if (a) {\n>      run();\n>    }\n>    const a'))
  await key('Control+z')
  await rows.nth(1).evaluate((el) => getSelection().collapse(el.firstChild, 0))
  await key('Backspace')
  await check(inserted.replace('1;\n>    \n', '1;\n'))
  await key('Control+z')
  await head()
  await key('End')
  await key('Delete')
  await check(inserted.replace('1;\n>    \n', '1;\n'))
  await key('Control+z')
  await shot('quote-code-live')
  await quote.locator('li .codebox pre code').evaluate((code) => {
    const nodes = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    while (nodes.nextNode()) {
      const i = nodes.currentNode.data.indexOf(';')
      if (i >= 0) return getSelection().collapse(nodes.currentNode, i + 1)
    }
    throw Error('Missing first statement')
  })
  await key('Enter')
  await type('const b = 2;')
  await check(inserted.replace('a = 1;', 'a = 1;\n>    const b = 2;'))
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'copy') return send(m)
      window.copied = m.text
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
    }
  })
  await quote.locator('li .codebox [data-act=code]').click()
  assert.equal(await page.evaluate(() => window.copied), code.replace('a = 1;', 'a = 1;\nconst b = 2;'))
  await key('Control+z')
  await key('Control+z')
  await check(inserted)
  await key('Control+e')
  await page.waitForSelector('.read blockquote li .codebox')
  assert.equal(await page.locator('.read blockquote li pre code').innerText(), code)
  await shot('quote-code')
  await key('Control+e')
  await quote.waitFor()
  await undo()
  await place('第二项')
  await paste('~~~js\n~~~')
  await quote.locator('li pre.emptyFence').click()
  await paste('const a = 1;\nconst b = 2;')
  await check(
    original.replace('第二项', '第二项\n>    ~~~js\n>    const a = 1;\n>    const b = 2;\n>    ~~~\n>    '),
  )
  await key('Control+z')
  await check(original.replace('第二项', '第二项\n>    ~~~js\n>    ~~~\n>    '))
  await undo()
  await place('引用正文')
  await paste(code, '<pre><code class="language-js">' + code + '</code></pre>')
  await quote.locator('.codebox').waitFor()
  await check(
    original.replace('引用正文', '引用正文\n> ```js\n> const a = 1;\n> \n>   console.log(a);\n> ```\n> '),
  )
  await undo()
  await place('第二项')
  await paste(picture + '\n\n~~~js\nconst a = 1;\n~~~')
  await quote.locator('li .codebox').waitFor()
  await check(
    original.replace(
      '第二项',
      '第二项' + picture + '\n>    \n>    ~~~js\n>    const a = 1;\n>    ~~~\n>    ',
    ),
  )
  await undo()
  await place('列表内引用')
  await paste('~~~js\nconst a = 1;\n~~~')
  await page.locator('.live li blockquote .codebox').waitFor()
  await check(original.replace('列表内引用', '列表内引用\n  > ~~~js\n  > const a = 1;\n  > ~~~\n  > '))
  await undo()
  console.log(
    'PASS quoted image, nested multiline paste, Markdown and HTML code in quote/list, exact BOM/CRLF',
  )
  const list = page.locator('.live section[data-block] ol[start]').last()
  for (const marker of ['3.', '3', '9)', '999999999.']) {
    await key('Control+End')
    await type(marker)
    await key('Space')
    await list.waitFor()
    assert.equal(await list.getAttribute('start'), String(parseInt(marker)))
    const prefix = original + '\n' + marker + (/\d$/.test(marker) ? '. ' : ' ')
    await check(prefix)
    if (marker === '3') {
      await type('第三项')
      await key('Enter')
      await check(prefix + '第三项\n4. ')
      await shot('image-list')
      await key('Control+z')
      await key('Control+z')
    }
    await key('Control+z')
    await check(original + marker)
    await undo()
  }
  for (const value of ['3元', '10.5', '1234567890.']) {
    await key('Control+End')
    await type(value)
    await key('Space')
    await check(original + value + ' ')
    await undo()
  }
  await place('普通文字')
  await key('Enter')
  await type('3')
  await key('Space')
  await check(original.replace('普通文字', '普通文字\n3 '))
  assert.deepEqual(errors, [])
  console.log('PASS ordered list after image, continuation, marker limits, ambiguity and single-step undo')
} finally {
  await quit()
}
