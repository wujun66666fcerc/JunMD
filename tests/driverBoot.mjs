import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
    const { page } = app
    await page.locator('.welcome').first().waitFor()
    await page.keyboard.press('Control+,')
    await page.getByRole('tab', { name: '常规', selected: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    if (process.platform === 'win32' && process.env.JUNMD_TEST_ISOLATE !== '0') {
      const desktop = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `
        Add-Type -Name Desktop -Namespace QA -MemberDefinition '
          [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint id);
          [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr unused);
          [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr h, int index, System.Text.StringBuilder text, int size, out int needed);'
        $handle = & ./tests/windowHandle.ps1 ${app.child.pid}
        $thread = [QA.Desktop]::GetWindowThreadProcessId($handle,[IntPtr]::Zero)
        $desk = [QA.Desktop]::GetThreadDesktop($thread)
        $name = New-Object Text.StringBuilder 256
        $size = 0
        if (!$thread -or ![QA.Desktop]::GetUserObjectInformation($desk, 2, $name, 512, [ref]$size)) { exit 1 }
        $name.ToString()
      `,
        ],
        { windowsHide: true, encoding: 'utf8' },
      ).trim()
      assert.match(desktop, /^JunMD-QA-[a-f0-9]{32}$/)
      assert.equal(desktop, process.env.JUNMD_QA_DESKTOP)
      console.log('PASS application window on private Windows desktop')
    }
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
