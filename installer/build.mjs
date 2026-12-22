import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'
import { updateManifest } from './manifest.mjs'

const compiler = '.build/inno/tools/ISCC.exe'
// Inno's wizard header uses a Windows bitmap. Render the same mark as the app at high DPI.
const size = 160
const mark = fs.readFileSync('.build/app/ui/mark.png').toString('base64')
const logo = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="160" height="160">
  <image x="16" y="16" width="128" height="128" xlink:href="data:image/png;base64,${mark}"/>
</svg>`
const pixels = new Resvg(logo, { fitTo: { mode: 'width', value: size }, background: 'white' }).render().pixels
const bmp = Buffer.alloc(54 + size * size * 3)
bmp.write('BM')
for (const [at, n] of [
  [2, bmp.length],
  [10, 54],
  [14, 40],
  [18, size],
  [22, size],
  [34, bmp.length - 54],
])
  bmp.writeUInt32LE(n, at)
bmp.writeUInt16LE(1, 26)
bmp.writeUInt16LE(24, 28)
for (let y = 0; y < size; y++)
  for (let x = 0; x < size; x++)
    for (let c = 0; c < 3; c++)
      bmp[54 + (y * size + x) * 3 + c] = pixels[((size - 1 - y) * size + x) * 4 + 2 - c]
fs.writeFileSync('.build/wizard.bmp', bmp)
const { version, author } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const run = (exe, ...args) => execFileSync(exe, args, { stdio: 'inherit', windowsHide: true })
if (!fs.existsSync(compiler)) {
  const zip = '.build/inno.zip'
  run(
    'curl.exe',
    '-fLsS',
    '--retry',
    '3',
    'https://api.nuget.org/v3-flatcontainer/tools.innosetup/6.4.3/tools.innosetup.6.4.3.nupkg',
    '-o',
    zip,
  )
  if (sha(zip) !== '9d67a2b1155ca5bc825475ceb907aa357c5feb42e474cfd5347eddeef5ad92a5')
    throw Error('安装编译器校验失败')
  fs.mkdirSync('.build/inno', { recursive: true })
  run('tar.exe', '-xf', zip, '-C', '.build/inno')
  fs.unlinkSync(zip)
}
// The Evergreen bootstrapper is updated in place by Microsoft. Check its Authenticode chain and publisher.
const bootstrap = '.build/MicrosoftEdgeWebview2Setup.exe'
if (!fs.existsSync(bootstrap))
  run(
    'curl.exe',
    '-fLsS',
    '--retry',
    '3',
    'https://go.microsoft.com/fwlink/p/?LinkId=2124703',
    '-o',
    bootstrap,
  )
run(
  'powershell.exe',
  '-NoProfile',
  '-Command',
  `Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"; $s=Get-AuthenticodeSignature -LiteralPath '.build/MicrosoftEdgeWebview2Setup.exe'; if($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo('SimpleName',$false) -ne 'Microsoft Corporation'){throw 'Invalid WebView2 setup signature'}`,
)
const share = process.argv[2] === '--share'
const qa = share ? undefined : process.argv[2]
if (qa && !/^installer-[a-zA-Z0-9]{6}$/.test(qa)) throw Error('测试目录无效')
const buildVersion = (qa && process.argv[3]) || version
if (!/^\d+\.\d+\.\d+$/.test(buildVersion)) throw Error('版本号无效')
const name = 'JunMD-Setup-' + buildVersion + '-x64.exe'
const destination = path.resolve('发行', name)
if (!qa && (fs.existsSync(destination + '.sha256') || (share && fs.existsSync(destination))))
  throw Error('已有同版本安装包，请为新更新递增版本号，保留已分享的原件')
// Keep an unverified installer out of the directory scanned by installed clients.
const folder = path.resolve(qa ? '.build/qa/' + qa : share ? fs.mkdtempSync('.build/share-') : '发行')
fs.mkdirSync(folder, { recursive: true })
const flags = ['/Q', '/O' + folder, '/DVersion=' + buildVersion, '/DAuthor=' + author]
if (qa) flags.push('/DTestName=' + qa, '/DTestDir=' + folder)
run(compiler, ...flags, 'installer/JunMD.iss')
const file = path.join(folder, name)
const digest = sha(file)
if (share) {
  run(process.execPath, 'tests/installer.mjs', '--release', folder)
  if (sha(file) !== digest) throw Error('验收期间安装包已变更')
}
const manifest =
  !qa && process.env.JUNMD_RELEASE_URL && updateManifest(version, process.env.JUNMD_RELEASE_URL, digest)
if (share) {
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL)
  if (sha(destination) !== digest) throw Error('发行包校验值不一致')
  fs.writeFileSync(destination + '.sha256', digest + '  ' + name + '\n', { flag: 'wx' })
}
if (manifest) fs.writeFileSync(path.join('发行', 'JunMD-latest.json'), manifest)
console.log(share ? destination : file, fs.statSync(file).size, digest)
