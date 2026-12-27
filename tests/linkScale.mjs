import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { launch, root } from './driver.mjs'
const dir = fs.mkdtempSync(path.join(root, 'link-scale-'))
const file = path.join(dir, '清单.md')
const profile = path.join(dir, 'work')
fs.writeFileSync(file, '一段文字。\n\n## 项目清单')
fs.mkdirSync(profile)
const records = {}
const n = 8000
const children = Array.from({ length: n }, (_, i) => {
  const doc = 'd' + i,
    name = '项目清单-' + String(i).padStart(4, '0') + '.md'
  records[doc] = {
    id: doc,
    name,
    path: path.join(dir, '资料', '一部分较深的目录', '放在一起的清单', String(i % 36), name),
    assets: [],
    tags: [],
    notes: [],
  }
  return { id: 'item' + i, name: '', doc, children: [] }
})
const group = { id: 'testfolder', name: '文档', fold: process.argv.includes('--fold'), children }
fs.writeFileSync(
  path.join(profile, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records,
    tree: [{ id: 'junmd-home', name: 'Home', fold: true, children: [group] }],
  }),
)
const { page, ctx, errors, quit } = await launch([file], path.relative(root, profile))
try {
  await page.locator('.paper.read').waitFor()
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').waitFor()
  await page.keyboard.press('Control+Home')
  const sess = await ctx.newCDPSession(page)
  await sess.send('Performance.enable')
  const metrics = async () =>
    Object.fromEntries(
      (await sess.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]),
    )
  const before = await metrics()
  console.log(
    'tree and elements',
    await page.evaluate(() => [
      document.querySelectorAll('.treeRow').length,
      document.querySelectorAll('*').length,
    ]),
  )
  if (process.argv.includes('--slow')) await sess.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const perf = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const root = document.querySelector('.paper.live')
    const input = () => document.querySelector('dialog input')
    const rows = () => document.querySelector('.linkResults')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const times = [],
      typing = []
    let count
    await frame()
    for (let j = 0; j < 7; j++) {
      const t = performance.now()
      root.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'k',
          code: 'KeyK',
          ctrlKey: true,
        }),
      )
      await Promise.resolve()
      count = rows().scrollHeight
      times.push(Math.round(performance.now() - t))
      for (const v of ['项', '项目', '项目清单', '项目清单-4', '项目清单-40', '项目清单-4000']) {
        await frame()
        const now = performance.now()
        set.call(input(), v)
        input().dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: v }))
        await Promise.resolve()
        rows().getBoundingClientRect()
        typing.push(Math.round(performance.now() - now))
      }
      document.querySelector('dialog [aria-label="关闭"]').click()
      await frame()
    }
    typing.sort((a, b) => a - b)
    return { times, typing: [typing[20], typing[39], typing.at(-1)], count }
  })
  console.log('Ctrl+K 8000 files', perf)
  const after = await metrics()
  console.log(
    'ms x7',
    Object.fromEntries(
      ['LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration'].map((k) => [
        k,
        Math.round((after[k] - before[k]) * 1000),
      ]),
    ),
  )
  await sess.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await page.keyboard.press('Control+k')
  const active = page.locator('.linkResults [aria-selected="true"]')
  assert.equal(await active.getAttribute('aria-setsize'), String(n + 1))
  await page.locator('dialog input').fill('项目清单-')
  await page.waitForFunction(
    (n) =>
      Number(document.querySelector('.linkResults [aria-selected="true"]')?.getAttribute('aria-setsize')) ===
      n,
    n,
  )
  await page.locator('.linkResults').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await page.waitForFunction(
    (n) =>
      Number(document.querySelector('.linkResults [aria-selected="true"]')?.getAttribute('aria-posinset')) >
      n - 30,
    n,
  )
  await page.keyboard.press('PageDown')
  await page.waitForFunction(
    (n) =>
      Number(document.querySelector('.linkResults [aria-selected="true"]')?.getAttribute('aria-posinset')) ===
      n,
    n,
  )
  assert.match(await active.innerText(), /项目清单-7999\.md/)
  assert((await page.locator('.linkResults button').count()) < 100)
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
} finally {
  await quit()
}
