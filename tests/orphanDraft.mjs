import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'unlinked-'))
const profile = path.basename(dir)
const workspace = path.join(dir, 'workspace.json')
const draft = '起风了\n还没抄完的一句'
const payload = {
  version: 1,
  started: true,
  unsaved: { orphan: { text: draft, encoding: 'utf-8', eol: '\n', hash: '' } },
}
fs.writeFileSync(workspace, JSON.stringify(payload))
const { page, quit, delay, errors } = await launch([], profile)
try {
  const dialog = page.getByRole('dialog', { name: '发现未保存的草稿' })
  await dialog.getByText('恢复编辑').click()
  await page.waitForSelector('.filename[data-save-state="unsaved"]')
  await page.waitForSelector('.paper.live')
  await page.keyboard.press('Control+/')
  assert.equal(await page.locator('.writer').inputValue(), draft)
  await delay(800)
  const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
  assert.equal(state.unsaved.orphan.text, draft)
  assert.equal(state.records.orphan.path, '')
  assert.deepEqual(errors, [])
  console.log('PASS recover an unlinked draft as an untitled document')
} finally {
  await quit()
}

const file = path.join(dir, '改过的原件.md')
fs.writeFileSync(file, '另一台设备的修改')
const legacy = fs.mkdtempSync(path.join(root, 'legacy-draft-'))
const entry = { id: 'old', name: path.basename(file), path: file }
fs.writeFileSync(
  path.join(legacy, 'workspace.json'),
  JSON.stringify({
    version: 1,
    started: true,
    records: { old: entry },
    unsaved: { old: { text: draft, encoding: 'utf-8', eol: '\n' } },
  }),
)
const app = await launch([], path.basename(legacy))
try {
  await app.page.getByRole('button', { name: '恢复编辑' }).click()
  await app.page.waitForSelector('.problem')
  await app.page.keyboard.press('Control+s')
  await app.delay(500)
  assert.equal(
    fs.readFileSync(file, 'utf8'),
    '另一台设备的修改',
    '没有旧文件校验值时不能直接用恢复稿替换当前文件',
  )
  await app.page.waitForSelector('.filename[data-save-state="unsaved"]')
  assert.deepEqual(app.errors, [])
  console.log('PASS a legacy draft without its saved hash cannot silently overwrite a new disk version')
} finally {
  await app.quit()
}
