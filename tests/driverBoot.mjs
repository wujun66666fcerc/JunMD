import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { launch, root } from './driver.mjs'

const profile = fs.mkdtempSync(path.join(root, 'driver-'))
const endpoints = []
const connect = chromium.connectOverCDP.bind(chromium)
chromium.connectOverCDP = (url, options) => {
  endpoints.push(url)
  return connect(url, options)
}
for (let i = 0; i < 2; i++) {
  const app = await launch([], path.basename(profile))
  try {
    await app.page.waitForSelector('body')
    assert.deepEqual(app.errors, [])
  } finally {
    await app.quit()
  }
}
console.log('Driver', process.version, process.versions.uv, 'connection attempts', endpoints.length)
assert.equal(endpoints.length, 2, 'one connection per launch, including same-profile restart')
assert.notEqual(endpoints[0], endpoints[1])
for (const endpoint of endpoints)
  assert.match(endpoint, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]+$/i)
if (process.platform === 'win32') assert.notEqual(process.version, 'v24.15.0')
console.log('PASS fresh and reused profile publish distinct browser endpoints')
