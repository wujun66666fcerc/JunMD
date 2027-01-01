import * as fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { suggestions } from './src/codeLanguage.ts'
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit', windowsHide: true })
const cloudTest = process.argv.includes('--cloud-test')
const out = cloudTest ? '.build/cloud-app' : '.build/app',
  sdk = '.build/wv',
  lib = sdk + '/lib/net462'
for (const dir of ['.build', out + '/ui']) fs.mkdirSync(dir, { recursive: true })
if (!fs.existsSync(lib + '/Microsoft.Web.WebView2.Core.dll')) {
  const zip = '.build/wv.zip'
  run('curl.exe', [
    '-fLsS',
    '--retry',
    '3',
    'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4022.49/microsoft.web.webview2.1.0.4022.49.nupkg',
    '-o',
    zip,
  ])
  if (
    createHash('sha256').update(fs.readFileSync(zip)).digest('hex') !==
    'ee9de67e5bb9ef3a96c5689b2efc8188e2df160a0e79234c0404243782fde5fb'
  )
    throw Error('WebView2 SDK 校验失败')
  fs.mkdirSync(sdk, { recursive: true })
  run('tar.exe', ['-xf', zip, '-C', sdk])
  fs.unlinkSync(zip)
}
// Keep the hand-tuned small sizes. The first ICO entry is the 256 px PNG used by WebView and Setup.
const icon = fs.readFileSync('design-system/junmd/logo/JunMD.ico')
const start = icon.readUInt32LE(18)
const mark = icon.subarray(start, start + icon.readUInt32LE(14))
if (icon.readUInt16LE(6) !== 0 || mark.readUInt32BE(0) !== 0x89504e47)
  throw Error('JunMD.ico 首帧应为 256 × 256 PNG')
fs.writeFileSync('.build/icon.ico', icon)
const { version, author } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
fs.writeFileSync(
  '.build/Version.cs',
  `using System.Reflection;
[assembly:AssemblyVersion("${version}.0")]
[assembly:AssemblyCompany(${JSON.stringify(author)})]
[assembly:AssemblyCopyright(${JSON.stringify('© ' + author)})]`,
)
const dlls = ['Core', 'WinForms'].map((n) => 'Microsoft.Web.WebView2.' + n + '.dll')
for (const dll of dlls) fs.copyFileSync(lib + '/' + dll, out + '/' + dll)
fs.copyFileSync(sdk + '/runtimes/win-x64/native/WebView2Loader.dll', out + '/WebView2Loader.dll')
fs.writeFileSync(
  out + '/ThirdParty.txt',
  ['LICENSE', 'NOTICE'].map((n) => fs.readFileSync(sdk + '/' + n + '.txt', 'utf8')).join('\n'),
)
run(process.env.WINDIR + '/Microsoft.NET/Framework64/v4.0.30319/csc.exe', [
  '/nologo',
  '/target:winexe',
  '/platform:x64',
  '/optimize+',
  '/codepage:65001',
  '/win32icon:.build/icon.ico',
  '/win32manifest:desktop/JunMD.manifest',
  '/resource:desktop/UpdateKey.xml,UpdateKey',
  '/out:' + out + '/JunMD.exe',
  '.build\\Version.cs',
  ...(cloudTest ? ['/define:CLOUD_TEST'] : []),
  '/r:System.Security.dll',
  '/r:System.Web.Extensions.dll',
  '/r:System.Net.Http.dll',
  '/r:System.Xaml.dll',
  ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'PresentationCore'].map(
    (n) => '/r:' + process.env.WINDIR + '\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\' + n + '.dll',
  ),
  ...dlls.map((n) => '/r:' + lib + '/' + n),
  ...fs
    .readdirSync('desktop')
    .filter((f) => f.endsWith('.cs'))
    .map((f) => 'desktop\\' + f),
])
// Bundle only picker assets. No icon requests leave the machine.
const iconSet = JSON.parse(fs.readFileSync('node_modules/@iconify-json/material-icon-theme/icons.json'))
const iconAliases = {
  text: 'document',
  js: 'javascript',
  ts: 'typescript',
  sql: 'database',
  bash: 'console',
  jsx: 'react',
  tsx: 'react-ts',
  jsonc: 'json',
  json5: 'json',
  scss: 'sass',
  dockerfile: 'docker',
  ini: 'settings',
  latex: 'tex',
  toml: 'toml-light',
}
const languageIcons = {}
for (const { id } of suggestions('')) {
  const name = iconAliases[id] ?? id
  const { left = 0, top = 0, width = 16, height = 16, body } = iconSet.icons[name]
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    [left, top, width, height].join(' ') +
    '">' +
    body +
    '</svg>'
  languageIcons[id] = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
}
fs.appendFileSync(
  out + '/ThirdParty.txt',
  '\n\nMaterial Icon Theme · https://github.com/material-extensions/vscode-material-icon-theme\n' +
    fs.readFileSync('desktop/MaterialIconTheme.LICENSE', 'utf8'),
)
const config = {
  entryPoints: ['src/main.tsx'],
  bundle: true,
  outdir: out + '/ui',
  minify: true,
  splitting: true,
  format: 'esm',
  target: 'chrome120',
  legalComments: 'external',
  metafile: true,
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  assetNames: 'assets/[name]-[hash]',
  chunkNames: 'chunks/[name]-[hash]',
  define: { 'process.env.NODE_ENV': '"production"' },
}
const [result, worker] = await Promise.all([
  build({ ...config, define: { ...config.define, __LANGUAGE_ICONS__: JSON.stringify(languageIcons) } }),
  build({ ...config, entryPoints: ['src/formatWorker.ts', 'src/searchWorker.ts'], splitting: false }),
  build({
    entryPoints: ['src/htmlBridge.ts'],
    bundle: true,
    outfile: out + '/ui/htmlBridge.js',
    minify: true,
    format: 'iife',
    target: 'chrome120',
    legalComments: 'none',
  }),
])
// Copy PDF.js runtime worker, CMaps and standard fonts for offline CJK PDF rendering.
function copyIfNewer(src, dest) {
  if (!fs.existsSync(dest) || fs.statSync(src).mtimeMs > fs.statSync(dest).mtimeMs) {
    fs.mkdirSync(dest.slice(0, Math.max(dest.lastIndexOf('/'), dest.lastIndexOf('\\'))), { recursive: true })
    fs.copyFileSync(src, dest)
  }
}
function copyDirIfNewer(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = srcDir + '/' + entry.name
    const dest = destDir + '/' + entry.name
    if (entry.isDirectory()) copyDirIfNewer(src, dest)
    else copyIfNewer(src, dest)
  }
}
const pdfjsSrc = 'node_modules/pdfjs-dist'
const pdfjsOut = out + '/ui/pdfjs'
copyIfNewer(pdfjsSrc + '/build/pdf.worker.min.mjs', pdfjsOut + '/pdf.worker.min.mjs')
copyDirIfNewer(pdfjsSrc + '/cmaps', pdfjsOut + '/cmaps')
copyDirIfNewer(pdfjsSrc + '/standard_fonts', pdfjsOut + '/standard_fonts')
fs.copyFileSync('docs/使用说明.md', out + '/使用说明.md')
for (const f of fs.readdirSync(out + '/ui/chunks'))
  if (
    !result.metafile.outputs[out + '/ui/chunks/' + f] &&
    !result.metafile.outputs[out + '/ui/chunks/' + f.replace(/\.LEGAL\.txt$/, '')]
  )
    fs.unlinkSync(out + '/ui/chunks/' + f)
const mainImports = (result.metafile.outputs[out + '/ui/main.js']?.imports ?? [])
  .filter((i) => i.kind === 'import-statement' && !i.external && i.path.startsWith(out + '/ui/'))
  .map((i) => i.path.slice((out + '/ui/').length))
const preloadTags = mainImports
  .map((p) => `<link rel="modulepreload" href="${p}">`)
  .join('\n    ')
const page = fs
  .readFileSync('src/index.html', 'utf8')
  .replace(
    /main\.(css|js)/g,
    (file) =>
      file +
      '?v=' +
      createHash('sha256')
        .update(fs.readFileSync(out + '/ui/' + file))
        .digest('hex')
        .slice(0, 16),
  )
  .replace('</head>', preloadTags ? '    ' + preloadTags + '\n  </head>' : '</head>')
fs.writeFileSync(out + '/ui/index.html', page)
fs.copyFileSync('src/lake.svg', out + '/ui/lake.svg')
fs.writeFileSync(out + '/ui/mark.png', mark)
fs.rmSync(out + '/ui/mark.svg', { force: true })
const bundledPackages = new Set(
  Object.keys({ ...result.metafile.inputs, ...worker.metafile.inputs })
    .filter((x) => x.startsWith('node_modules/'))
    .map((x) =>
      x
        .split('/')
        .slice(0, x.startsWith('node_modules/@') ? 3 : 2)
        .join('/'),
    ),
)
bundledPackages.add('node_modules/pdfjs-dist')
for (const name of bundledPackages) {
  for (const file of fs
    .readdirSync(name)
    .filter((x) => /^(license(\.md|\.txt)?|third_party_notices\.md)$/i.test(x)))
    fs.appendFileSync(
      out + '/ThirdParty.txt',
      '\n\n' + name.slice(13) + '\n' + fs.readFileSync(name + '/' + file, 'utf8'),
    )
}
