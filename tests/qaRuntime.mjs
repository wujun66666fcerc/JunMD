import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Win32 desktops on the same window station share the system clipboard.
// Bind the backup to the case even when a runner imports it by another name.
export function requireClipboardBackup(url) {
  const name = path.parse(fileURLToPath(url)).name
  if (process.env.JUNMD_QA_CLIPBOARD?.toLowerCase() !== name.toLowerCase())
    throw Error(
      '此用例会改写系统剪贴板。请在专用测试环境运行 powershell.exe -NoProfile -STA -File tests/check.ps1 ' +
        name,
    )
}

// Start before any test can create a window. Descendants (including an
// installer restarting JunMD) inherit the desktop. Fail closed on errors.
if (process.platform === 'win32' && process.env.JUNMD_TEST_ISOLATE !== '0' && !process.env.JUNMD_QA_DESKTOP) {
  if (!process.argv[1]) throw Error('请通过桌面测试脚本启动验收')
  const quote = (arg) => '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"'
  const command = [process.execPath, ...process.execArgv, ...process.argv.slice(1)].map(quote).join(' ')
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('./desktop.ps1', import.meta.url))],
    {
      stdio: 'inherit',
      windowsHide: true,
      env: { ...process.env, JUNMD_QA_COMMAND: command },
    },
  )
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}

// Windows Node 24.15.0 can terminate inside a TCP connect, before JS can
// catch an error (nodejs/node#63620, #62561). Switch before any test work,
// never retry a failed test. Keep this runtime out of the installed app.
if (process.platform === 'win32' && process.version === 'v24.15.0') {
  const version = '24.24.0'
  const dir = path.resolve('.build/qa-node', version)
  const exe = path.join(dir, 'node.exe')
  const sha = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
  const valid = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sha
  if (!process.argv[1]) throw Error('Windows 桌面验收请使用 Node 24.16 或更新的 24.x')
  if (!fs.existsSync(exe)) {
    fs.mkdirSync(dir, { recursive: true })
    const temp = exe + '.' + process.pid
    try {
      console.log('Windows 验收将使用独立的 Node ' + version + '，仅首次下载')
      execFileSync(
        'curl.exe',
        [
          '-fLsS',
          '--retry',
          '2',
          '--max-time',
          '180',
          'https://nodejs.org/dist/v' + version + '/win-x64/node.exe',
          '-o',
          temp,
        ],
        { stdio: 'inherit', windowsHide: true },
      )
      if (!valid(temp)) throw Error('验收 Node 校验失败')
      fs.renameSync(temp, exe)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }
  if (!valid(exe)) throw Error('验收 Node 缓存校验失败，请检查 ' + exe)
  const result = spawnSync(exe, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH },
  })
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}
