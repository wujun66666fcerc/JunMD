// Run the production data object and paste state machine with a real WinForms
// dispatcher. Substitute the OS input/clipboard boundary, never target a chat.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
fs.mkdirSync('.build/qa', { recursive: true })
const dir = fs.mkdtempSync(path.resolve('.build/qa/clipboard-'))
const fw = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319')
const exe = path.join(dir, 'clipboard.exe')
const options = { windowsHide: true, stdio: 'inherit', timeout: 30000 }
execFileSync(
  path.join(fw, 'csc.exe'),
  [
    '/nologo',
    '/platform:x64',
    '/codepage:65001',
    '/main:JunMD.ClipboardTest',
    '/out:' + exe,
    '/r:System.Web.Extensions.dll',
    '/r:System.Net.Http.dll',
    '/r:System.Security.dll',
    '/r:System.Xaml.dll',
    ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'PresentationCore'].map(
      (n) => '/r:' + path.join(fw, 'WPF', n + '.dll'),
    ),
    ...['Core', 'WinForms'].map(
      (n) => '/r:' + path.resolve('.build/app/Microsoft.Web.WebView2.' + n + '.dll'),
    ),
    ...fs
      .readdirSync('desktop')
      .filter((f) => f.endsWith('.cs') && f !== 'PasteHost.cs')
      .map((f) => path.join('desktop', f)),
    path.join('tests', 'clipboard.cs'),
  ],
  options,
)
execFileSync(exe, [], { ...options, cwd: dir, env: { ...process.env, JUNMD_PROFILE: dir } })
