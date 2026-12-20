// Run locally with a Markdown file. Only copies are opened, in isolated profiles.
import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { captureReading } from './exportReading.mjs'
const variants = {
  default: { theme: 'light', size: 17, line: 1.9, width: 790 },
  compact: { theme: 'paper', size: 14, line: 1.55, width: 620 },
  large: { theme: 'dark', size: 21, line: 2.1, width: 920 },
  extreme: { theme: 'warm', size: 26, line: 2.3, width: 510 },
  mint: { theme: 'mint', size: 18, line: 1.75, width: 700 },
}
const [, , input, variant = 'default'] = process.argv
const prefs = variants[variant]
assert(prefs)
const dir = fs.mkdtempSync(path.join(root, 'corpus-'))
console.log(dir)
const file = path.join(dir, path.basename(input))
const profile = path.join(dir, 'profile')
fs.mkdirSync(profile)
fs.copyFileSync(input, file)
const src = fs.readFileSync(file, 'utf8')
const candidates = src
  .split(/\r?\n/)
  .flatMap((line) => line.match(/[\u4e00-\u9fff]{9,20}|[a-zA-Z]{4,}(?: [a-zA-Z]{3,}){2,4}/g) || [])
  .filter((t) => src.indexOf(t) === src.lastIndexOf(t))
const notes = (process.argv.includes('--plain') || !candidates.length ? [] : [0, 0.5, 0.9]).map((f, i) => {
  const quote = candidates[Math.floor(candidates.length * f)]
  return {
    id: 'm' + i,
    at: src.indexOf(quote),
    quote,
    kind: i === 1 ? 'pen' : 'highlight',
    memo: 'Review ' + i,
    color: i === 1 ? '#66b6ff' : '#ffcf46',
    tags: ['QA'],
    assets: [],
  }
})
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    prefs,
    records: { test: { id: 'test', path: file, name: path.basename(file), notes, tags: [], assets: [] } },
  }),
)
const { page, errors, quit } = await launch([file], path.relative(root, profile))
try {
  await page.waitForSelector('.paper.read section', { timeout: 30000 })
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.paper.read .diagram')].every((el) =>
        el.querySelector('svg,.diagramError'),
      ),
    null,
    { timeout: 60000 },
  )
  console.log(
    variant,
    await page.evaluate(() =>
      ['.formula', '.inlineFormula', '.diagram svg', '.wide', 'mark[data-note]'].map(
        (s) => document.querySelectorAll('.paper.read ' + s).length,
      ),
    ),
  )
  const problems = await page
    .locator('.paper.read :is(.diagramError, .formula small,.inlineFormula small)')
    .allTextContents()
  assert.equal(problems.length, 0, '阅读窗口包含未渲染的图表或公式')
  const clipped = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.querySelectorAll('.paper.read .diagram foreignObject')]
      .map((el) => {
        const child = el.firstElementChild
        return [child.scrollWidth - el.width.baseVal.value, child.scrollHeight - el.height.baseVal.value]
      })
      .filter(([x, y]) => x > 1 || y > 1)
  })
  assert.deepEqual(clipped, [], '图表文字溢出节点')
  const collisions = await page.locator('.paper.read .diagram .labelText + .loopText').evaluateAll(
    (titles) =>
      titles.filter((title) => {
        const label = title.previousElementSibling.getBoundingClientRect()
        const box = title.getBoundingClientRect()
        return box.left < label.right && box.top < label.bottom && box.bottom > label.top
      }).length,
  )
  assert.equal(collisions, 0, '时序图分支标签和条件重叠')
  if (notes.length) assert((await page.locator('.paper.read mark[data-note]').count()) >= notes.length)
  if (process.argv.includes('--visual')) {
    await captureReading(page, dir, true)
    const labels = await page.evaluate(() =>
      [...document.querySelectorAll('.paper.read .diagram svg :is(text,foreignObject)')]
        .filter((el) => el.getBoundingClientRect().height && !el.closest('defs,marker,clipPath,mask,pattern'))
        .map((el) => el.textContent.trim())
        .filter(Boolean),
    )
    fs.writeFileSync(path.join(dir, 'reader', 'labels.json'), JSON.stringify(labels))
  }
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) =>
      m.op !== 'exportDestination'
        ? send(m)
        : chrome.webview.dispatchEvent(
            new MessageEvent('message', { data: { id: m.id, result: { path: window.output, hash: '' } } }),
          )
  })
  for (const format of process.argv.includes('--html')
    ? ['html']
    : process.argv.includes('--pdf')
      ? ['pdf']
      : ['pdf', 'word']) {
    const output = path.join(dir, format === 'word' ? 'review.docx' : 'review.' + format)
    await page.evaluate((x) => (window.output = x), output)
    await page.keyboard.press('Control+p')
    await page.waitForSelector('.exportChoices')
    if (notes.length) await page.locator('.exportChoices input').check()
    const t = performance.now()
    await page.locator('[data-format=' + format + ']').click()
    await page.waitForFunction(
      () =>
        !document.querySelector('.exportChoices') || document.querySelector('.exportChoices [role=alert]'),
      null,
      { timeout: 180000 },
    )
    if (!fs.existsSync(output))
      throw Error((await page.locator('.exportChoices [role=alert]').innerText()).slice(0, 160))
    console.log(format, Math.round(performance.now() - t), 'ms', fs.statSync(output).size)
  }
  assert.equal(src, fs.readFileSync(file, 'utf8'))
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
