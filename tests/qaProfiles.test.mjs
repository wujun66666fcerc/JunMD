import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { auditProfiles, identify, releaseProfile, reportProfile } from './qaProfiles.mjs'

test('recycle only verified new WebView data for successful, stopped isolated sessions', async (t) => {
  const batch = auditProfiles()
  const other = auditProfiles()
  t.after(() => {
    fs.rmSync(batch.root, { recursive: true, force: true })
    fs.rmSync(other.root, { recursive: true, force: true })
  })
  const writeProfile = (name, root = batch.root) => {
    const home = path.join(root, name)
    const web = path.join(home, 'WebView')
    fs.mkdirSync(web, { recursive: true })
    fs.writeFileSync(path.join(web, 'cache'), 'generated')
    fs.writeFileSync(path.join(home, 'workspace.json'), '{}')
    fs.writeFileSync(path.join(home, 'sample.md'), 'fixture')
    return web
  }
  const fresh = writeProfile('first')
  const busy = writeProfile('busy')
  const existing = writeProfile('previous')
  const wrong = writeProfile('replaced')
  const bad = writeProfile('missing')
  const external = writeProfile('elsewhere', other.root)
  const linked = writeProfile('linked')
  fs.symlinkSync(path.dirname(external), path.join(linked, 'junction'), 'junction')
  t.after(() => {
    if (fs.existsSync(path.join(linked, 'junction'))) fs.unlinkSync(path.join(linked, 'junction'))
  })
  // A finished process, a profile reused by another still-active instance,
  // a missing process list and an unclaimed pre-existing directory.
  const stopped = 2147483646
  for (const dir of [fresh, busy, external, linked, bad]) batch.remember(identify(dir, [stopped]))
  batch.remember(identify(busy, [process.pid]))
  batch.remember(await reportProfile({}, bad))
  batch.remember(null)
  batch.remember(identify(path.relative('.', existing), [stopped]))
  batch.remember({ ...identify(wrong, [stopped]), identity: 'different' })
  const result = await batch.release(0)
  assert.equal(result, 1)
  assert.equal(await batch.release(0), 0)
  assert(!fs.existsSync(fresh))
  for (const file of ['workspace.json', 'sample.md'])
    assert(fs.existsSync(path.join(path.dirname(fresh), file)))
  for (const dir of [busy, existing, wrong, bad, external, linked])
    assert.equal(fs.readFileSync(path.join(dir, 'cache'), 'utf8'), 'generated')

  const single = writeProfile('single', other.root)
  assert.equal(await releaseProfile(identify(single, [process.pid]), 0), false)
  assert(fs.existsSync(single))
  assert.equal(await releaseProfile(identify(linked, [stopped]), 0), false)
  assert(fs.existsSync(linked))
  assert.equal(await releaseProfile(identify(single, [stopped]), 0), true)
  assert(!fs.existsSync(single))
})
