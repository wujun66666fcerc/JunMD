import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root, traceGrip } from './driver.mjs'

const home = fs.mkdtempSync(path.join(root, 'tour-'))
const example = path.join(home, '原稿.md')
const original = '# 原稿\r\n\r\n保持不变\r\n'
fs.writeFileSync(example, original)
const profile = path.basename(home) + '/data'
const version = JSON.parse(fs.readFileSync('package.json')).version
const marker = path.join(home, 'data', 'tour-version')
const used = path.join(home, 'data', 'used-versions')
const workspace = path.join(home, 'data', 'workspace.json')
async function run(fn, args = [example]) {
  const app = await launch(args, profile, { tour: true })
  try {
    if (args.length) await app.page.locator('.paper.read').waitFor()
    await fn(app, app.page.frameLocator('iframe[title="新手引导"]'))
    assert.deepEqual(app.errors, [])
    assert.equal(fs.readFileSync(example, 'utf8'), original)
  } finally {
    await app.quit()
  }
}
await run(async ({ page, shot }, frame) => {
  await frame.getByRole('button', { name: '使用示例文档' }).waitFor()
  const starts = await page.evaluate(() =>
    [window, document.querySelector('iframe').contentWindow].map((w) => {
      const nav = w.performance.getEntriesByType('navigation')[0]
      const css = w.performance.getEntriesByType('resource').find((e) => e.name.includes('/main.css'))
      return Math.round(css.startTime - nav.responseEnd)
    }),
  )
  console.log('Local HTML response to stylesheet request (ms)', starts)
  assert(
    starts.every((t) => t < 1500),
    'Local navigation stalled before stylesheet loading',
  )
  await shot('tour-start')
  await page.getByRole('button', { name: '退出引导' }).click()
  await page.locator('iframe').waitFor({ state: 'detached' })
  assert.equal(fs.readFileSync(marker, 'utf8'), version)
})
console.log('PASS auto-start, skip and persist on first display')
await run(async ({ page, shot, delay }, frame) => {
  const step = async (id) => {
    await page.locator('.tourWindow[data-step="' + id + '"]').waitFor()
    await delay(200)
  }
  await delay(300)
  assert.equal(await page.locator('iframe').count(), 0)
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByText('重新体验新手引导', { exact: true }).click()
  await step('drop')
  const drag = async (a, b) => {
    const start = await a.boundingBox(),
      end = await b.boundingBox()
    await page.mouse.move(start.x + 12, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 18 })
    await delay(80)
    await page.mouse.up()
  }
  const f = (s) => frame.locator(s).first()
  const press = (k) => page.keyboard.press(k)
  const paragraph = (text) => frame.locator('.paper p').filter({ hasText: text }).first()
  await drag(f('.tourBatch'), f('.tourLanding'))
  await step('sort')
  await shot('tour-library')
  const pack = frame.locator('.treeRow').filter({ hasText: '装备清单' }).first()
  await drag(pack, f('#ride-folder'))
  await step('copy')
  assert.doesNotMatch(await f('.tourCue').innerText(), /拖/)
  assert.equal(await f('.tourChat').count(), 0)
  const start = await paragraph('周六').boundingBox(),
    end = await paragraph('傍晚').boundingBox()
  await page.mouse.move(start.x + 1, start.y + 10)
  await page.mouse.down()
  await page.mouse.move(end.x + 191, end.y + 13, { steps: 25 })
  await page.mouse.up()
  await frame.getByText('复制选中的图文').waitFor()
  assert.equal(await f('.tourChat').count(), 0)
  await press('Control+c')
  await step('paste')
  assert.match(await f('.tourChat').innerText(), /Codex.*ChatGPT.*Gemini/s)
  assert.doesNotMatch(await f('.tourChat').innerText(), /不发送/)
  assert.deepEqual(await frame.locator('.tourInput kbd').allTextContents(), ['Ctrl', 'V'])
  assert.equal(await frame.locator('.tourCue').count(), 0)
  await press('Control+v')
  await step('result')
  assert.match(await f('.tourInput').innerText(), /周六.*〔图 1〕.*傍晚/s)
  await shot('tour-attachment')
  await frame.getByText('聊天应用', { exact: true }).click()
  assert.equal(await f('.tourInput span img').evaluate((i) => i.naturalWidth), 640)
  await frame.getByText('继续练习').click()
  await step('edit')
  await paragraph('周六').dblclick({ position: { x: 20, y: 11 } })
  await step('insert')
  assert.equal(await f('.tourHints .tourPulse').count(), 0)
  await f('.insertPin button').click()
  await frame.getByText('待办清单', { exact: true }).first().click()
  await step('resize')
  await f('.photo img').click()
  await shot('tour-resizing')
  const corner = await f('[data-corner="se"]:visible').boundingBox()
  await page.mouse.move(corner.x + 3, corner.y + 3)
  await page.mouse.down()
  await page.mouse.move(corner.x - 65, corner.y - 20, { steps: 12 })
  await page.mouse.up()
  await step('movePhoto')
  const practice = page.frames().find((child) => child.url().endsWith('#practice'))
  await traceGrip(practice)
  const moveToText = async (source) => {
    const target = f('.tourCaret')
    await target.waitFor()
    // Wait for the actual object to settle. The illustrated insertion point
    // must agree with the real editor's caret before release.
    await source.hover()
    const end = await target.boundingBox()
    try {
      await page.mouse.down()
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 22 })
      const live = f('.dropLine.dropCaret:visible')
      await live.waitFor()
      // The editor paints its marker on the next animation frame.
      await practice.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const caret = await live.boundingBox()
      assert(Math.abs(caret.x - end.x) < 3, JSON.stringify({ end, caret }))
      assert(
        end.y + end.height / 2 >= caret.y && end.y + end.height / 2 <= caret.y + caret.height,
        JSON.stringify({ end, caret }),
      )
    } catch (error) {
      console.log('Media pointer events', await practice.evaluate(() => window.gripTrace))
      await shot('tour-drag-error')
      throw error
    } finally {
      await page.mouse.up()
    }
  }
  await moveToText(f('.photo img'))
  await step('zoomFormula')
  await f('.tourHints[data-for="zoomFormula"] .tourCue').waitFor()
  const formula = await f('.inlineFormula').boundingBox(),
    tip = await f('.tourCue').boundingBox()
  assert(
    tip.x >= formula.x + formula.width ||
      tip.y + tip.height <= formula.y ||
      tip.y >= formula.y + formula.height,
  )
  await frame.locator('.inlineFormula').hover()
  const grip = await f('.inlineFormula .zoomGrip').boundingBox()
  await page.mouse.move(grip.x + 7, grip.y + 7)
  await page.mouse.down()
  await page.mouse.move(grip.x + 34, grip.y + 13, { steps: 15 })
  await page.mouse.up()
  await step('moveFormula')
  await f('.tourCaret').waitFor()
  assert.notEqual(await f('.inlineFormula .zoomGrip').getAttribute('aria-valuenow'), '100')
  await moveToText(f('.inlineFormula'))
  await step('read')
  await press('Control+e')
  await step('mark')
  const line = await paragraph('落日').boundingBox()
  await page.mouse.move(line.x + 1, line.y + 11)
  await page.mouse.down()
  await page.mouse.move(line.x + 159, line.y + 11, { steps: 12 })
  await page.mouse.up()
  await f('.writeMemo').click()
  await step('memo')
  await f('.bubble textarea').fill('记得带相机')
  await shot('tour-writing')
  await press('Control+Enter')
  await step('inlineMemo')
  await f('.marginEntry button').dblclick()
  await f('.marginEdit textarea').fill('记得带相机和电池')
  await frame.getByText('改几个字，点气泡外保存').waitFor()
  await f('.paper h1').first().click()
  assert.equal(await f('.marginEntry bdi').textContent(), '记得带相机和电池')
  await step('notebook')
  await f('[aria-label="私人笔记"]').click()
  await delay(180)
  await f('.notelist>button').click()
  await step('search')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await press('Control+Shift+f')
  await f('.global input').fill('骑行')
  await f('.results button').waitFor()
  await frame.getByText('搜「骑行」，点结果或关闭继续').waitFor()
  // Check the entire entrance, even when a fast run happens to skip the first frame.
  const gap = await f('.tourCue').evaluate((cue) => {
    const rise = cue.getAnimations().find((a) => a.animationName === 'tourRise')
    const filters = document.querySelector('.filters')
    const measure = () => filters.getBoundingClientRect().top - cue.getBoundingClientRect().bottom
    if (!rise) return measure()
    rise.currentTime = 0
    const first = measure()
    rise.finish()
    return Math.min(first, measure())
  })
  assert(gap > 0, 'search guidance crossed into the filters by ' + -gap + 'px')
  await f('.global [aria-label="关闭"]').click()
  await step('split')
  await f('[aria-label="左右分栏"]').click()
  await step('choose')
  await pack.click()
  await step('nest')
  await f('[aria-label="上下分栏"]').click()
  await step('route')
  await frame.locator('.treeRow').filter({ hasText: '路线备忘' }).click()
  await step('swap')
  assert.equal(await frame.locator('.paneTab').count(), 3)
  const gear = frame.locator('.paneTab').filter({ hasText: '装备清单' })
  const orig = await gear.boundingBox()
  const dividers = () =>
    frame.locator('.split > i').evaluateAll((bars) => bars.map((bar) => [bar.className, bar.style.cssText]))
  const layout = await dividers()
  await shot('tour-three')
  await drag(gear, f('.paneTab'))
  await step('preferences')
  assert.deepEqual(await dividers(), layout)
  assert.equal(await frame.locator('.paneDragTitle,[data-exchange],[data-lifted],[data-settling]').count(), 0)
  assert((await gear.boundingBox()).x < orig.x - 60)
  await f('[aria-label="阅读偏好"]').click()
  await delay(170)
  await f('.preferences [aria-label="关闭"]').click()
  await step('export')
  await press('Control+p')
  await f('.exportChoices').waitFor()
  await shot('tour-export-dialog')
  assert.match(await f('.exportChoices p').innerText(), /不会生成文件/)
  assert.equal(await frame.locator('.tourCue').count(), 0)
  await f('[data-format="word"]').click()
  await step('done')
  assert.equal(await frame.locator('.tourCue').count(), 0)
  await page.getByText('完成体验', { exact: true }).click()
  await page.locator('.paper.read').waitFor()
  assert.equal(await page.locator('.pane').count(), 1)
  assert.equal(await page.locator('.treeRow.leaf').count(), 1)
  await delay(500)
  assert(!fs.readFileSync(workspace, 'utf8').includes('环湖骑行'))
  console.log(
    'PASS replay and hands-on tour, real drag, selection, copy/paste preview, edits, notes, search, panes, export and workspace isolation',
  )
})
const state = JSON.parse(fs.readFileSync(workspace))
state.unsaved = {
  [state.layout.pane.doc]: { text: '待恢复草稿', clean: original, encoding: 'utf-8', eol: '\r\n' },
}
state.prefs.theme = 'dark'
fs.writeFileSync(workspace, JSON.stringify(state))
fs.writeFileSync(used, '1.7.19')
fs.unlinkSync(marker)
await run(async ({ page, delay, shot }, frame) => {
  const notice = page.getByRole('dialog', { name: 'JunMD 已更新' })
  await page.getByText('恢复编辑', { exact: true }).waitFor()
  assert(!fs.existsSync(marker))
  assert.equal(await notice.count(), 0)
  await page.getByText('恢复编辑', { exact: true }).click()
  await notice.waitFor()
  assert(!fs.existsSync(marker))
  await notice.getByText('知道了').click()
  await page.locator('.tourWindow[data-step="drop"]').waitFor()
  await page.setViewportSize({ width: 760, height: 488 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await shot('tour-small-dark')
  await page.getByText('跳过此步', { exact: true }).click()
  await page.locator('.tourWindow[data-step="sort"]').waitFor()
  await page.getByText('自动演示', { exact: true }).click()
  await page.locator('.tourWindow[data-step="copy"]').waitFor({ timeout: 6000 })
  await page.getByText('暂停演示', { exact: true }).click()
  await frame.locator('.tourCue').waitFor()
  await frame.locator('.paper h1').click()
  await page.keyboard.press('Escape')
  await page.locator('iframe').waitFor({ state: 'detached' })
  assert.equal(fs.readFileSync(marker, 'utf8'), version)
  await delay(100)
  assert.match(await page.locator('.paper.read').innerText(), /待恢复草稿/)
  console.log('PASS recovery before notice before tour, skip one, pause, Esc, restored draft')
}, [])
const batch = fs.mkdtempSync(path.join(root, 'guide-drop-'))
const docs = ['一', '二', '三'].map((n) => path.join(batch, n + '.md'))
docs.forEach((file) => fs.writeFileSync(file, original))
const fresh = await launch([], path.basename(batch) + '/data', { tour: true })
try {
  const { page } = fresh
  await page.locator('.tourWindow[data-step="drop"]').waitFor()
  const client = await page.context().newCDPSession(page)
  const box = await page.frameLocator('iframe').locator('.tourLanding').boundingBox()
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await client.send('Input.dispatchDragEvent', {
      type,
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      data: { files: docs, items: [], dragOperationsMask: 1 },
    })
  }
  await page.locator('.tourWindow[data-step="sort"]').waitFor()
  await page.getByText('退出引导', { exact: true }).click()
  assert.deepEqual(await page.locator('.treeRow').allTextContents(), ['Home', '一.md', '二.md', '三.md'])
  assert.equal(await page.locator('.filename').innerText(), '三.md')
  for (const file of docs) assert.equal(fs.readFileSync(file, 'utf8'), original)
  assert.deepEqual(fresh.errors, [])
  console.log('PASS empty profile, file drop to real Home, samples remain isolated')
} finally {
  await fresh.quit()
}

// Use the production catalogue, including chapters that enter with no prior setup.
delete state.unsaved
fs.writeFileSync(workspace, JSON.stringify(state))
fs.writeFileSync(marker, '1.8.0')
fs.writeFileSync(used, '1.8.0')
await run(async ({ page, delay, shot }, frame) => {
  await page.getByText('知道了').click()
  await page.setViewportSize({ width: 760, height: 488 })
  for (const id of ['movePhoto', 'zoomFormula', 'moveFormula', 'inlineMemo', 'nest', 'route']) {
    await page.locator('.tourWindow[data-step="' + id + '"]').waitFor()
    const cue = frame.locator('.tourHints[data-for="' + id + '"]')
    await cue.waitFor()
    if (id === 'movePhoto' || id === 'moveFormula') await cue.locator('.tourCaret').waitFor()
    if (id === 'nest') assert.equal(await frame.locator('.paneTab').count(), 2)
    if (id === 'route') assert.equal(await frame.locator('.paneTab').count(), 3)
    await delay(350)
    if (id === 'movePhoto') await shot('tour-delta')
    await cue.getByLabel('演示这一步').click()
  }
  await page.locator('.tourWindow[data-step="done"]').waitFor()
  assert.equal(fs.readFileSync(marker, 'utf8'), version)
  assert.equal(await frame.locator('.paneTab').filter({ hasText: '路线备忘' }).count(), 1)
  await page.getByText('完成体验').click()
  await page.keyboard.press('Control+,')
  await page.getByText('重新体验新手引导').click()
  await page.locator('.tourWindow[data-step="drop"]').waitFor()
  for (const id of ['sort', 'copy', 'edit']) {
    await page.getByText('跳过此步', { exact: true }).click()
    await page.locator('.tourWindow[data-step="' + id + '"]').waitFor()
    if (id === 'copy') await delay(650)
  }
  assert.equal(await frame.locator('.tourChat').count(), 0)
  await frame.locator('.tourHints[data-for="edit"] button').click()
  await frame.getByText('点行旁的 ＋ 插入内容').waitFor()
  await frame.locator('.tourHints[data-for="insert"] button').click()
  await frame.locator('.insertPin > button:visible').waitFor()
  await frame.locator('.tourHints[data-for="insert"]').getByText('插入待办清单').waitFor()
  await shot('tour-insert-menu')
  await page.getByText('退出引导').click()
  console.log('PASS incremental tour, full replay, skipping copy skips paste')
})
fs.writeFileSync(marker, '1.8.8')
await run(async ({ page, shot }, frame) => {
  await page.locator('.tourWindow[data-step="inlineMemo"]').waitFor()
  await frame.locator('.marginEntry bdi').waitFor()
  await shot('tour-inline')
  await frame.getByLabel('演示这一步').click()
  await frame.locator('.marginEdit textarea').waitFor()
  await page.locator('.tourWindow[data-step="done"]').waitFor()
  await page.getByText('完成体验').click()
  console.log('PASS standalone 1.8.9 margin editing lesson')
})
