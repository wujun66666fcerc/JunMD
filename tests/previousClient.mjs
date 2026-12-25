import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { root } from './driver.mjs'

// Build a low-version client exclusively in a disposable, isolated QA directory.
export function previousClient(dir, source, key) {
  assert.equal(path.dirname(dir), root)
  assert.match(path.basename(dir), /^(installer|download)-[a-zA-Z0-9]{6}$/)
  const out = path.join(dir, 'app')
  const exe = path.join(out, 'JunMD.exe')
  fs.writeFileSync(path.join(dir, 'previous.cs'), source)
  fs.writeFileSync(path.join(dir, 'version.cs'), '[assembly:System.Reflection.AssemblyVersion("1.5.29.0")]')
  const fw = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319')
  execFileSync(
    path.join(fw, 'csc.exe'),
    [
      '/nologo',
      '/target:winexe',
      '/platform:x64',
      '/codepage:65001',
      '/resource:' + key + ',UpdateKey',
      '/out:' + exe,
      '/r:System.Web.Extensions.dll',
      '/r:System.Net.Http.dll',
      '/r:System.Security.dll',
      '/r:System.Xaml.dll',
      ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'PresentationCore'].map(
        (n) => '/r:' + path.join(fw, 'WPF', n + '.dll'),
      ),
      ...['Core', 'WinForms'].map((n) => '/r:' + path.join(out, 'Microsoft.Web.WebView2.' + n + '.dll')),
      ...fs
        .readdirSync('desktop')
        .filter((f) => f.endsWith('.cs') && f !== 'OfficialUpdates.cs')
        .map((f) => path.join('desktop', f)),
      path.join(dir, 'previous.cs'),
      path.join(dir, 'version.cs'),
    ],
    { windowsHide: true, stdio: 'inherit', timeout: 60000 },
  )
  return exe
}
