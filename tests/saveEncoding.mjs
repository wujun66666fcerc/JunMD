import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'encoding-'))
const profile = path.basename(dir) + '/data'
const file = path.join(dir, '中文原件.md')
const workspace = path.join(root, profile, 'workspace.json')
const before = 'd6d00d0acec4'
const after = before + '95328236'
const bytes = () => fs.readFileSync(file).toString('hex')
fs.writeFileSync(file, Buffer.from(before, 'hex'))
const first = await launch([file], profile)
let disk
try {
  const { page, rpc } = first
  await page.locator('.paper.read p').waitFor()
  async function save(expected) {
    await page.keyboard.press('Control+s')
    await page.locator('.problem, .filename[data-save-state="saved"]').first().waitFor()
    assert.equal(bytes(), expected)
    assert.equal(await page.locator('.problem').count(), 0)
  }
  await page.keyboard.press('Control+e')
  await page.locator('.paper.live').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('𠀀')
  await save(after)
  await page.keyboard.press('Control+z')
  await save(before)
  await page.keyboard.press('Control+y')
  await save(after)
  disk = await rpc('read', { path: file })
  assert.equal(disk.text, '中\r\n文𠀀')
  console.log('PASS four-byte GB18030, CRLF, undo and redo')
  for (const [encoding, hex, add, expected = 'A'] of [
    ['utf-8', '41', '42'],
    ['gb18030', 'd6d095328236', '42', '中𠀀'],
    ['bom', 'efbbbfefbbbf41', '42', '\ufeffA'],
    ['utf-16', 'fffe4100', '4200'],
    ['utf-16BE', 'feff0041', '0042'],
    ['utf-32', 'fffe000041000000', '42000000'],
    ['utf-32BE', '0000feff00000041', '00000042'],
  ]) {
    const dest = path.join(dir, encoding + '.md')
    fs.writeFileSync(dest, Buffer.from(hex, 'hex'))
    const data = await rpc('read', { path: dest })
    assert.equal(data.encoding, encoding)
    assert.equal(data.text, expected)
    await rpc('save', { ...data, path: dest, text: data.text + 'B' })
    assert.equal(fs.readFileSync(dest).toString('hex'), hex + add)
  }
  for (const hex of ['efbbbf41e282', 'fffe4100ff', 'feffd800', '0000feff0000']) {
    const dest = path.join(dir, '残缺.md')
    fs.writeFileSync(dest, Buffer.from(hex, 'hex'))
    await assert.rejects(rpc('read', { path: dest }), /编码/)
  }
  await assert.rejects(rpc('save', { ...disk, path: file, text: '不应写入', encoding: 'unknown' }), /编码/)
  assert.equal(bytes(), after)
  assert.deepEqual(first.errors, [])
  console.log('PASS seven encodings round-trip and four incomplete sequences refused')
  for (let i = 0; i < 100 && !fs.existsSync(workspace); i++) await first.delay(40)
} finally {
  await first.quit()
}

// A draft stored by a previous runtime can carry a differently cased name.
const state = JSON.parse(fs.readFileSync(workspace, 'utf8'))
state.unsaved = {
  [state.layout.pane.doc]: {
    hash: disk.hash,
    encoding: 'GB18030',
    eol: '\r\n',
    text: '中\n文𠀀测试',
  },
}
fs.writeFileSync(workspace, JSON.stringify(state))
const next = await launch([], profile)
try {
  const { page, errors } = next
  await page.getByRole('dialog', { name: '发现未保存的草稿' }).getByText('恢复编辑').click()
  await page.getByText('文𠀀测试', { exact: false }).first().waitFor()
  await page.keyboard.press('Control+s')
  await page.locator('.problem, .filename[data-save-state="saved"]').first().waitFor()
  assert.equal(bytes(), after + 'b2e2cad4')
  assert.deepEqual(errors, [])
  console.log('PASS legacy uppercase GB18030 draft saves without recoding')
} finally {
  await next.quit()
}
