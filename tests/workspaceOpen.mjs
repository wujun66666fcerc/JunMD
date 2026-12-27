import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'
import { lockSample, waitForWorkspace } from './fileLock.mjs'

const blocked = process.argv.includes('--blocked'),
  slow = process.argv.includes('--locked'),
  future = process.argv.includes('--future')
const dir = fs.mkdtempSync(path.join(root, 'open-workspace-'))
const profile = path.join(dir, 'data')
fs.mkdirSync(profile)
const state = path.join(profile, 'workspace.json')
const primary = JSON.stringify({
  version: 1,
  started: true,
  tree: [
    { id: 'junmd-home', name: 'Home', children: [{ id: 'important', name: '保留的分类', children: [] }] },
  ],
})
const backup = JSON.stringify({ version: 1, started: true })
const file = path.join(dir, '随后打开.md')
fs.writeFileSync(file, '打开时指定的正文。')
if (blocked) fs.mkdirSync(state)
else fs.writeFileSync(state, future ? '{"version":2}' : primary)
fs.writeFileSync(state + '.bak', backup)
let release, app
try {
  if (slow) release = await lockSample(state)
  app = await launch([file], path.relative(root, profile))
  const { page, delay, errors, rpc, shot } = app
  const text = page.locator('.paper.read p').filter({ hasText: '打开时指定的正文。' })
  if (slow || future || blocked) {
    await page
      .getByText(future ? /工作区版本不兼容/ : /workspace\.json/)
      .first()
      .waitFor({ timeout: 5000 })
    if (slow) await release()
    if (blocked) {
      assert.ok(fs.statSync(state).isDirectory())
      fs.renameSync(state, state + '.folder')
      fs.writeFileSync(state, primary)
    } else assert.equal(fs.readFileSync(state, 'utf8'), future ? '{"version":2}' : primary)
    assert.equal(fs.readFileSync(state + '.bak', 'utf8'), backup)
    assert(!fs.readdirSync(profile).some((s) => s.includes('.damaged-')))
    const retry = page.getByRole('button', { name: '重试', exact: true })
    if (process.argv.includes('--shots')) {
      await page.setViewportSize({ width: 1024, height: 600 })
      await shot(future ? 'open-future' : 'open-locked')
      await page.setViewportSize({ width: 390, height: 308 })
      await shot(future ? 'open-future-compact' : 'open-locked-compact')
    }
    assert.equal(await retry.count(), 1)
    assert.equal(await retry.evaluate((el) => document.activeElement === el), true)
    if (future) {
      // A second shell open can arrive while the first is awaiting retry.
      const next = path.join(dir, '第二次双击.md')
      fs.writeFileSync(next, '在错误页等待期间打开。')
      execFileSync(path.resolve(process.env.JUNMD_TEST_EXE || '.build/app/JunMD.exe'), [next], {
        env: { ...process.env, JUNMD_PROFILE: profile },
        timeout: 5000,
        windowsHide: true,
      })
      fs.writeFileSync(state, primary)
    }
    await page.keyboard.press('Enter')
    if (future) {
      await page
        .locator('.paper.read p')
        .filter({ hasText: '在错误页等待期间打开。' })
        .waitFor({ timeout: 5000 })
      await page.getByRole('button', { name: '后退', exact: true }).click()
      assert.equal(await page.locator('.treeRow.leaf').count(), 2)
    }
  }
  await text.waitFor({ timeout: 4400 })
  await page.locator('#important').waitFor()
  await waitForWorkspace(state, (s) => s.layout?.pane?.doc)
  if (!slow && !future && !blocked) {
    release = await lockSample(state)
    const t = performance.now()
    const result = rpc('boot').catch((e) => e.message)
    await delay(110)
    await release()
    const data = await result
    console.log(
      'short lock ms',
      Math.round(performance.now() - t),
      data.damaged ?? String(data).slice(0, 118),
    )
    assert.equal(data.damaged, false)
    assert.equal(
      JSON.parse(data.state).tree[0].children.find((x) => x.id === 'important')?.name,
      '保留的分类',
    )
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '打开时指定的正文。')
  assert.deepEqual(errors, [])
  console.log(
    'PASS open after',
    future
      ? 'future workspace'
      : blocked
        ? 'unreadable primary'
        : slow
          ? 'persistent sharing violation'
          : 'short sharing violation',
  )
} finally {
  await release?.()
  await app?.quit()
}
