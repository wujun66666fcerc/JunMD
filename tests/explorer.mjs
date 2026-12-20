import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.join(root, 'explorer-'))
const main = path.join(dir, 'original.md')
fs.writeFileSync(main, '# Original')
const app = await launch([main], path.basename(dir) + '/user')
const { page, child, delay } = app
try {
  await page.waitForSelector('.paper')
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(main))
  for (const state of ['cover', 'min', 'focus']) {
    const file = path.join(dir, 'JunMD-test-' + state + '.md')
    fs.writeFileSync(file, '# ' + state + '\n\n原始内容')
    if (state === 'focus') await page.keyboard.press('F11')
    await delay(550)
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-STA', '-NoProfile', '-File', 'tests/explorer.ps1', String(child.pid), file, state],
      { encoding: 'utf8', timeout: 33000 },
    )
    console.log(stdout.trim(), await page.locator('.treeRow').allTextContents())
    await page
      .locator('.treeRow')
      .filter({ hasText: path.basename(file) })
      .click()
    await delay(540)
    await page.keyboard.press('Control+e')
    await page.locator('.paper p').click()
    await delay(150)
    await page.keyboard.press('End')
    await page.keyboard.insertText('保存回原件')
    await page.keyboard.press('Control+s')
    await delay(530)
    assert(fs.readFileSync(file, 'utf8').includes('保存回原件'))
    console.log('PASS 05 Explorer ' + state + ' wrote to original')
  }
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.md')).length, 4)
} finally {
  await app.quit()
}
