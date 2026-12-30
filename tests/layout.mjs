import { launch, root } from './driver.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const dir = fs.mkdtempSync(path.join(root, 'layout-'))
const profile = path.basename(dir) + '/data'
const paths = ['一', '二', '三'].map((x) => {
  const f = path.join(dir, x + '.md')
  fs.writeFileSync(f, '# ' + x + '号文件\n\n可标记的句子\n\n' + '## 章节标题\n\n内容\n\n'.repeat(42))
  return f
})
const app = await launch([paths[0]], profile)
const { page, delay } = app
const click = async (n) => {
  await page.getByRole('button', { name: n, exact: true }).first().click()
  await delay(180)
}
try {
  await page.waitForSelector('.paper')
  for (const file of paths) {
    execFileSync(path.resolve('.build/app/JunMD.exe'), [file], {
      env: { ...process.env, JUNMD_PROFILE: path.join(root, profile) },
      timeout: 4000,
    })
    await delay(400)
    assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(file))
  }
  assert.equal(await page.locator('.treeRow:not(.db)').count(), 3)
  console.log('PASS 05 subsequent shell open goes to single instance')
  await page.locator('.treeRow:not(.db)').last().click()
  await delay(400)
  await page
    .locator('.paper p')
    .first()
    .evaluate((n) => {
      const r = document.createRange()
      r.selectNodeContents(n)
      getSelection().removeAllRanges()
      getSelection().addRange(r)
      n.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  await click('荧光笔')
  await click('源码')
  await page.locator('.writer').focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('新增前文\n\n')
  await click('源码')
  assert.equal((await page.locator('[data-note]').first().innerText()).trim(), '可标记的句子')
  console.log('PASS 08 anchor follows inserted text')
  await click('左右分栏')
  await page.locator('.library [aria-label="切换停靠侧"]').click()
  await page.locator('.outline [aria-label="切换停靠侧"]').first().click()
  await page.locator('.pane').last().locator('.paper h1').click()
  const sc = page.locator('.scroll').first()
  await sc.hover()
  await page.mouse.wheel(0, 820)
  await delay(480)
  const y = await sc.evaluate((n) => n.scrollTop)
  await page.locator('.treeRow:not(.db)').first().click()
  await delay(500)
  assert.equal(await page.locator('.library.right').count(), 1)
  assert.equal(await page.locator('.outline.left').count(), 1)
  assert.deepEqual(await page.locator('.pane h1').allTextContents(), ['一号文件', '三号文件'])
  assert.deepEqual(await page.locator('.outline .heading:first-child button:last-child').allTextContents(), [
    '一号文件',
    '三号文件',
  ])
  assert(y > 200 && y === (await sc.evaluate((n) => n.scrollTop)))
  console.log('PASS 04 after docking changes, outlines follow, hover stays independent')
  await page.keyboard.press('Alt+ArrowLeft')
  await delay(350)
  assert.equal(await page.locator('.active h1').innerText(), '一号文件')
  await page.keyboard.press('Alt+ArrowRight')
  await delay(350)
  assert.equal(await page.locator('.active h1').innerText(), '三号文件')
  console.log('PASS 04 independent back and forward')
  await page.locator('.active .paneTitle [aria-label="关闭分区"]').click()
  await click('源码')
  const area = page.locator('.writer').first()
  await area.evaluate((el) => {
    const at = el.value.indexOf('可标记的句子')
    el.focus()
    el.setSelectionRange(at, at + '可标记的句子'.length)
  })
  await page.keyboard.insertText('不同的文字')
  await click('源码')
  assert.equal(await page.locator('.paper [data-note]').first().textContent(), '不同的文字')
  await click('源码')
  await area.fill((await area.inputValue()).replace('不同的文字', '替换全文后找不到原句'))
  await click('源码')
  await click('私人笔记')
  assert((await page.locator('.notelist').innerText()).includes('需重新关联'))
  console.log('PASS 08 quote retained after deletion, reattach prompt visible')
  assert.equal(app.errors.length, 0)
} catch (e) {
  console.error(e)
  console.log((await page.locator('body').innerText()).slice(0, 200))
  await app.shot('layout-error')
  process.exitCode = 1
} finally {
  await app.quit()
}
