import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'interaction-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '拖入 试验.md')
const folder = path.join(dir, '我的 截图')
fs.mkdirSync(folder)
const original = path.join(folder, '截图 #1.png')
const png = (c) =>
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="80"><rect width="180" height="80" fill="' +
      c +
      '"/></svg>',
  )
    .render()
    .asPng()
fs.writeFileSync(original, png('#005511'))
fs.writeFileSync(path.join(folder, '同尺寸.png'), png('#005512'))
const doc = [
  '# 拖入试验',
  '需要编辑的正文。',
  '~~~js\nconst x="' + 'a'.repeat(260) + '"\n~~~',
  '|名称|内容|\n|---|---|\n|项目|' + 'A'.repeat(200) + '|',
  '$$x^2$$',
  '## 正文\n\n正文内容。\n\n'.repeat(360),
].join('\n\n')
fs.writeFileSync(file, doc)
const app = await launch([], profile)
const { page, delay, shot, rpc } = app
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const click = async (name) => {
  await button(name).click()
  await delay(130)
}
try {
  await page.waitForSelector('.welcome')
  const cdp = await app.ctx.newCDPSession(page)
  const drop = async (file, x, y) => {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x,
        y,
        data: { items: [], files: [file], dragOperationsMask: 1 },
      })
    await delay(500)
  }
  await drop(file, 450, 340)
  await page.waitForSelector('.paper.read')
  assert.equal(await page.locator('.treeRow.db').innerText(), 'Home')
  assert.equal(await page.locator('.treeRow:not(.db)').count(), 1)
  assert.equal(await page.locator('.treeRow:not(.db)').innerText(), path.basename(file))
  await drop(file, 460, 380)
  assert.equal(await page.locator('.treeRow:not(.db)').count(), 1)
  assert.equal(fs.readFileSync(file, 'utf8'), doc)
  console.log('PASS welcome and body drops, root dedup and original unchanged')
  const sc = page.locator('.scroll')
  const y = () => sc.evaluate((el) => el.scrollTop)
  for (const sel of ['pre', 'td', '.formula']) {
    await sc.evaluate((el) => (el.scrollTop = 0))
    await page
      .locator(sel)
      .first()
      .hover({ position: { x: 18, y: 10 } })
    const start = await y()
    await page.mouse.wheel(0, 210)
    await delay(310)
    assert.ok((await y()) - start > 120, sel + ' wheel blocked')
    console.log('PASS wheel over ' + sel)
  }
  await sc.evaluate((el) => (el.scrollTop = 0))
  await page.locator('pre').hover({ position: { x: 50, y: 10 } })
  await page.mouse.wheel(170, 0)
  await delay(350)
  assert.ok(
    await page.locator('pre').evaluate((el) => el.scrollLeft === 0 && el.scrollWidth === el.clientWidth),
  )
  await page.locator('.wide').hover()
  await page.mouse.wheel(170, 0)
  await page.waitForFunction(() => document.querySelector('.wide').scrollLeft > 0)
  const movement = []
  for (let i = 0; i < 24; i++) {
    await page.mouse.wheel(0, 145)
    movement.push(await y())
  }
  await delay(400)
  assert.ok((await y()) > 2900 && movement.every((n, i) => i === 0 || n >= movement[i - 1]))
  console.log('PASS wrapped code, horizontal table wheel, vertical burst', await y())
  await sc.evaluate((el) => (el.scrollTop = 0))
  await delay(250)
  await page.getByRole('button', { name: '设置中心', exact: true }).click()
  await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
  await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
  await page
    .locator('.paper p')
    .first()
    .dblclick({ position: { x: 34, y: 12 } })
  const writer = page.locator('.writer')
  await writer.waitFor()
  assert.ok(
    await writer.evaluate(
      (n) =>
        document.activeElement === n &&
        n.selectionStart > n.value.indexOf('需要') &&
        n.selectionStart < n.value.indexOf('正文'),
    ),
  )
  await page.keyboard.press('End')
  await page.keyboard.insertText('追加')
  await writer.dblclick({ position: { x: 30, y: 35 } })
  await page.waitForSelector('.paper.read')
  await delay(260)
  assert.equal(fs.readFileSync(file, 'utf8'), doc.replace('需要编辑的正文。', '需要编辑的正文。追加'))
  console.log('PASS double click caret and immediate save')
  for (const color of ['#005511', '#005513', '#005513']) {
    const result = await rpc('image', {
      reuse: true,
      path: dir,
      screenshots: folder,
      known: [],
      src: 'data:image/png;base64,' + png(color).toString('base64'),
    })
    if (color === '#005511') assert.equal(result.path, original)
    else assert.ok(result.path.includes('\\img\\jun-'))
  }
  assert.equal(fs.readdirSync(path.join(dir, 'img')).length, 1)
  console.log('PASS exact pixels, same size rejected, repeated paste deduplicated')
  await page.locator('.paper p').first().dblclick()
  await writer.waitFor()
  await page.keyboard.press('End')
  await page.evaluate((src) => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<img src="data:image/png;base64,' + src + '">')
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
    )
  }, png('#005513').toString('base64'))
  const photo = page.locator('.photo').first()
  await photo.waitFor()
  await page.keyboard.press('Control+e')
  await photo.click()
  await click('记号笔')
  await page.waitForSelector('.photo[data-pen="pen"]')
  await photo.click()
  await page.locator('.bubble textarea').fill('图上心得')
  await click('完成')
  await photo.click({ button: 'right' })
  assert(await page.locator('.menu').getByText('在文件资源管理器中打开').isVisible())
  await page.keyboard.press('Escape')
  assert(!fs.readFileSync(file, 'utf8').includes('图上心得'))
  console.log('PASS inline image annotation, private memo and Explorer action')
  const size = page.viewportSize() || (await page.evaluate(() => ({ width: innerWidth })))
  async function drag(sel, x, cancel = false) {
    const rect = await page
      .locator(sel + ' > header strong')
      .first()
      .boundingBox()
    await page.mouse.move(rect.x + 7, rect.y + 8)
    await page.mouse.down()
    await page.mouse.move(x, rect.y + 9, { steps: 10 })
    const target = await page.locator('.dockZone.target').innerText()
    const ghost = await page.locator('.flying header strong').boundingBox()
    assert.ok(Math.abs(ghost.x + 7 - x) < 5)
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await delay(350)
    assert.equal(await page.locator('.flying,.dockLayer').count(), 0)
    return target
  }
  assert.match(await drag('.library', size.width - 35), /靠窗/)
  assert.equal(await page.locator('.library.right').count(), 1)
  assert.match(await drag('.library', size.width - 310), /靠正文/)
  assert.equal(await page.locator('.pane .library.right').count(), 1)
  await drag('.outline', 80, true)
  assert.equal(await page.locator('.outline.right').count(), 1)
  await drag('.outline', 70)
  assert.equal(await page.locator('.outline.left').count(), 1)
  console.log('PASS real pointer tracking, dock/reorder/cancel')
  await delay(650)
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'workspace.json')))
  assert.equal(Object.values(state.records)[0].notes[0].memo, '图上心得')
  assert.equal(Object.values(state.records)[0].assets.length, 0)
  await drop(original, 470, 210)
  await page.keyboard.press('Control+s')
  await delay(360)
  assert.equal(await page.locator('.photo img').count(), 2)
  assert(
    await page
      .locator('.photo')
      .evaluateAll(
        (list, p) =>
          list.some((img) => img.dataset.path === p && img.querySelector('img').naturalWidth === 180),
        original,
      ),
  )
  assert.equal(fs.readdirSync(path.join(dir, 'img')).length, 1)
  console.log('PASS dropped picture with Chinese, space and hash references original')
  if (process.env.JUNMD_TEST_EXPLORER === '1') {
    await page
      .locator('.photo')
      .filter({ has: page.locator('img[alt*="#1"]') })
      .click({ button: 'right' })
    await page.locator('.menu').getByText('在文件资源管理器中打开').click()
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-STA',
        '-Command',
        `
      $shell=New-Object -ComObject Shell.Application
      for($i=0;$i -lt 35;$i++) {
        Start-Sleep -Milliseconds 200
        foreach($window in $shell.Windows()){
          if($window.Document.Folder.Self.Path -ne $env:QA_FOLDER){continue}
          $selected=$window.Document.SelectedItems()
          if($selected.Count -eq 1 -and $selected.Item(0).Path -eq $env:QA_IMAGE){
            $window.Quit()
            exit 0
          }
        }
      }
      throw 'Expected image is not selected'
    `,
      ],
      { windowsHide: true, env: { ...process.env, QA_FOLDER: folder, QA_IMAGE: original } },
    )
    console.log('PASS Windows Explorer opened and selected exact original')
  }
  assert.deepEqual(app.errors, [])
  await shot('interaction')
} catch (error) {
  console.error(error)
  await shot('interaction-failure')
  process.exitCode = 1
} finally {
  await app.quit()
}
