import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'global-keys-'))
const profile = path.join(dir, 'profile'),
  source = path.join(dir, '日记.md')
const original = '原稿\n\n清单正文'
fs.writeFileSync(source, original)
fs.mkdirSync(profile)
const records = {}
const children = Array.from({ length: 86 }, (_, i) => {
  const doc = 'd' + i
  const name =
    i === 0
      ? '慢文件.md'
      : i === 85
        ? '未读取.md'
        : i === 82
          ? '旧计划.md'
          : i === 83
            ? '计划汇总.md'
            : i === 84
              ? '计划.md'
              : '清单' + String(i).padStart(2, '0') + '.md'
  const file = path.join(dir, name)
  records[doc] = { id: doc, name, path: file, assets: [], tags: i === 0 ? ['清单'] : [], notes: [] }
  if (i !== 85) fs.writeFileSync(file, '# ' + name + '\n\n' + (i === 7 ? '只在正文中的内容' : '这是一篇笔记'))
  return { id: 'item' + i, name: '', doc, children: [] }
})
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [{ id: 'junmd-home', name: 'Home', children }],
  }),
)
const { page, errors, delay, quit, shot } = await launch([source], path.relative(root, profile))
const key = (k) => page.keyboard.press(k)
const search = page.locator('.global header input')
const buttons = page.locator('.results button')
const ready = () => page.waitForSelector('.results[aria-busy=false]', { state: 'attached', timeout: 8000 })
const checks = []
// Gate just one request. All reads still use real files and the native host.
const holdRead = (target) =>
  page.evaluate((path) => {
    const native = chrome.webview,
      send = native.postMessage.bind(native)
    native.postMessage = (m) => {
      if (m.op !== 'read' || m.path !== path) return send(m)
      native.postMessage = send
      window.releaseSample = () => {
        delete window.releaseSample
        send(m)
      }
    }
  }, target)
const held = () => page.waitForFunction(() => !!window.releaseSample)
const release = () => page.evaluate(() => window.releaseSample())
function check(desc, value) {
  console.log(value ? 'PASS' : 'FAIL', desc)
  if (!value) checks.push(desc)
}
const selected = () =>
  page.evaluate(() => {
    const input = document.querySelector('.global header input')
    const active = document.getElementById(input?.getAttribute('aria-activedescendant') ?? '')
    const box = document.querySelector('.results')?.getBoundingClientRect()
    const rect = active?.getBoundingClientRect()
    return {
      name: active?.querySelector('b')?.textContent,
      visible: rect && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1,
      focus: input === document.activeElement,
    }
  })
try {
  await page.waitForSelector('.paper.read')
  await key('Control+e')
  const run = page.locator('.live :is(p[data-run], p [data-run])').last()
  await run.waitFor()
  await run.evaluate((el) => {
    el.closest('.live').focus()
    const node = el.firstChild
    getSelection().setBaseAndExtent(node, 4, node, 2)
  })
  const beforeLive = await page.evaluate(() => getSelection().toString())
  assert.equal(beforeLive, '正文')
  await key('Control+Shift+f')
  await search.waitFor()
  await search.fill('试着搜索')
  await key('Escape')
  await search.waitFor({ state: 'hidden' })
  const afterLive = await page.evaluate(() => [
    document.activeElement.matches('.live'),
    getSelection().toString(),
    getSelection().anchorOffset > getSelection().focusOffset,
  ])
  check(
    'Esc restores backward selection in live editor',
    afterLive[0] && afterLive[1] === '正文' && afterLive[2],
  )
  await page.keyboard.insertText('草稿')
  check('typing replaces only the original selection', (await run.textContent()) === '清单草稿')
  await key('Control+z')
  check('one undo restores the paragraph', (await run.textContent()) === '清单正文')
  await key('Control+e')
  await page.waitForSelector('.paper.read')
  await key('Control+/')
  const writer = page.locator('.writer')
  await writer.waitFor()
  await key('Control+End')
  await key('Shift+ArrowLeft')
  const before = await writer.evaluate((el) => [el.selectionStart, el.selectionEnd])
  await key('Control+Shift+f')
  await search.waitFor()
  await key('Escape')
  await search.waitFor({ state: 'hidden' })
  check(
    'Esc returns to the editor with selection',
    await writer.evaluate(
      (el, range) =>
        document.activeElement === el && el.selectionStart === range[0] && el.selectionEnd === range[1],
      before,
    ),
  )
  await key('Control+Shift+f')
  await search.waitFor()
  await holdRead(records.d0.path)
  await search.fill('清单')
  await held()
  check('file results appear before a slow disk read', (await buttons.count()) > 0)
  check('first file is ready for Enter', (await selected()).name === '清单01.md')
  if (process.argv.includes('--shots')) await shot('global-pending')
  await release()
  await ready()
  const initial = await selected()
  check(
    'files precede matching body text',
    (await buttons.locator('b').first().textContent()) === '清单01.md',
  )
  check(
    'first result is selected and visible after scan',
    initial.visible && initial.focus && initial.name === '清单01.md',
  )
  check('missing file count', (await page.locator('.filters small').textContent()).includes('1 篇未读取'))
  await key('ArrowDown')
  check(
    'Down moves selection, input keeps focus',
    (await selected()).name === '清单02.md' && (await selected()).focus,
  )
  await search.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }),
    ),
  )
  await delay(100)
  check('IME Enter does not navigate', await search.isVisible())
  await key('ArrowUp')
  for (let i = 0; i < 61; i++) await key('ArrowDown')
  const deep = await selected()
  check('keyboard can cross the first page', deep.name === '清单62.md' && deep.visible && deep.focus)
  if (process.argv.includes('--shots')) await shot('global-deep')
  await key('Enter')
  await delay(450)
  check(
    'Enter opens selected file',
    !(await search.isVisible()) && (await page.locator('.filename').textContent()).includes('清单62.md'),
  )
  if (await search.isVisible()) await key('Escape')
  await key('Control+Shift+f')
  await search.waitFor()
  check(
    'reopen selects previous query',
    await search.evaluate((el) => el.value === '清单' && el.selectionStart === 0 && el.selectionEnd === 2),
  )
  await search.fill('计划')
  await ready()
  const rank = (await buttons.locator('b').allTextContents()).slice(0, 3)
  check('exact and prefix file names come first', rank.join('|') === '计划.md|计划汇总.md|旧计划.md')
  await search.fill('只在正文中')
  await ready()
  check(
    'text-only search resolves one hit',
    (await buttons.count()) === 1 && (await selected()).name === '清单07.md',
  )
  await key('Enter')
  await delay(400)
  check(
    'body Enter opens the matching document',
    !(await search.isVisible()) && (await page.locator('.filename').textContent()).includes('清单07.md'),
  )
  if (!(await search.isVisible())) await key('Control+Shift+f')
  await search.fill('根本没有这个文件')
  await ready()
  await key('Enter')
  check(
    'no matches leave search open',
    (await search.isVisible()) && (await buttons.count()) === 0 && !(await selected()).name,
  )
  await search.fill('清单76')
  await ready()
  const start = await page.locator('.filename').textContent()
  await holdRead(records.d76.path)
  await buttons.first().click()
  await held()
  await key('Escape')
  await release()
  await delay(600)
  check('Esc cancels a slow activation', (await page.locator('.filename').textContent()) === start)
  await key('Control+Shift+f')
  await search.fill('清单75')
  await ready()
  await holdRead(records.d75.path)
  await key('Enter')
  await held()
  await search.fill('清单74')
  await release()
  await ready()
  check(
    'changing the query cancels a pending navigation',
    (await search.isVisible()) &&
      (await page.locator('.filename').textContent()) === start &&
      (await selected()).name === '清单74.md',
  )
  await key('Escape')
  await key('Control+Shift+f')
  await holdRead(records.d0.path)
  await search.fill('清单23')
  await held()
  await key('Enter')
  await page.locator('.filename').filter({ hasText: '清单23.md' }).waitFor()
  await release()
  check('file opens before a blocked scan finishes', !(await search.isVisible()))
  assert.equal(fs.readFileSync(source, 'utf8'), original)
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
assert.deepEqual(checks, [])
