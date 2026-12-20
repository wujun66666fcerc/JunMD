import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export function updateManifest(version, page, sha256) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{64}$/.test(sha256))
    throw Error('安装包版本或 SHA-256 无效')
  const url = new URL(page)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Error('请提供无凭据的 HTTPS 发布页地址')
  return JSON.stringify({ version, url: url.href, sha256 }, null, 2)
}

// A public release page can be chosen after sharing the installer. Never rebuild it for a new URL.
export function manifestForPackage(folder, version, page) {
  const name = 'JunMD-Setup-' + version + '-x64.exe'
  const file = path.join(folder, name)
  const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  if (fs.readFileSync(file + '.sha256', 'utf8').trim() !== digest + '  ' + name)
    throw Error('安装包与分享版校验文件不一致，未生成清单')
  return updateManifest(version, page, digest)
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('请在 npm.cmd run feed -- 后提供一个 HTTPS 发布页地址')
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  const json = manifestForPackage('发行', version, process.argv[2])
  const dest = path.resolve('发行', 'JunMD-latest.json')
  fs.writeFileSync(dest, json)
  console.log('已生成本地清单', dest)
}
