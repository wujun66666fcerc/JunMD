import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { manifestForPackage } from '../installer/manifest.mjs'
import { categories, releases, releaseDelta } from '../src/releases.ts'

test('Offline announcements cover precisely the versions since the last use', () => {
  const { version } = JSON.parse(fs.readFileSync('package.json'))
  const ids = releases.map(([v]) => v)
  assert.equal(ids[0], version, '请在 src/releases.ts 首行补充本版面向用户的更新内容')
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(
    ids,
    ids.toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true })),
  )
  assert.deepEqual(categories, ['新增', '优化', '修复', '其他'])
  for (const [v, groups] of releases) {
    assert.match(v, /^\d+\.\d+\.\d+$/)
    assert.ok(Object.keys(groups).length, v)
    for (const [name, lines] of Object.entries(groups)) {
      assert.ok(categories.includes(name) && lines.length, v)
      assert.equal(new Set(lines).size, lines.length)
      for (const line of lines) assert.match(line, /^[^。！？\r\n]+。$/, v + ' ' + line)
    }
  }
  const versions = (a, b) => releaseDelta(a, b).map(([v]) => v)
  assert.deepEqual(versions('1.7.7', '1.7.8'), ['1.7.8'])
  assert.deepEqual(versions('1.5.8', '1.5.12'), ['1.5.12', '1.5.11', '1.5.9'])
  assert.deepEqual(versions('1.5.34', '1.7.1'), ['1.7.1', '1.7.0', '1.6.0'])
  for (const from of ['', 'bad', '1.7', version, '9.1.0']) assert.deepEqual(versions(from, version), [])
})

test('WebView uses the bundled application icon on startup and recovery', () => {
  const page = fs.readFileSync('src/index.html', 'utf8')
  assert.match(page, /<link rel="icon" [^>]*href="\.\/mark\.png"/)
})

test('The installer, app manifest, dependency lock and installation instructions agree', () => {
  const read = (file) => fs.readFileSync(file, 'utf8')
  const { version } = JSON.parse(read('package.json'))
  assert.equal(JSON.parse(read('installer/changes.json')).version, version)
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const lock = JSON.parse(read('package-lock.json'))
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
  const manifest = read('desktop/JunMD.manifest')
  assert.equal(manifest.match(/<assemblyIdentity\s+version="([^"]+)"/)?.[1], version + '.0')
  const name = 'JunMD-Setup-' + version + '-x64.exe'
  const readme = read('README.md')
  const release = 'https://github.com/wujun66666fcerc/JunMD-Releases/releases/'
  assert.ok(
    readme.includes('](' + release + 'download/v' + version + '/' + name + ')'),
    'README 安装包入口版本不符',
  )
  assert.ok(readme.includes('](' + release + 'latest)'))
  assert.ok(!readme.includes('](发行/'))
  for (const image of ['reading.png', 'source.png', 'panes.png', 'demo.gif']) {
    const file = 'docs/screenshots/' + image
    assert.ok(readme.includes('](' + file + ')') && fs.existsSync(file), file)
  }
  assert.ok(readme.includes('](https://github.com/wujun66666fcerc/JunMD/releases/tag/v' + version + ')'))
  assert.equal(read('docs/使用说明.md').match(/JunMD-Setup-[\d.]+-x64\.exe/)?.[0], name)
})

test('Generate a feed from the verified share without distributing or rebuilding the installer', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'junmd-feed-'))
  const name = 'JunMD-Setup-1.2.3-x64.exe'
  const file = path.join(folder, name)
  const url = 'https://example.org/release'
  const sha256 = createHash('sha256').update('test').digest('hex')
  try {
    fs.writeFileSync(file, 'test')
    fs.writeFileSync(file + '.sha256', sha256 + '  ' + name + '\n')
    const generate = (page) => manifestForPackage(folder, '1.2.3', page)
    assert.deepEqual(JSON.parse(generate(url)), { version: '1.2.3', url, sha256 })
    assert.throws(() => generate('http://example.org/release'), /HTTPS/)
    assert.throws(() => generate('https://user@example.org/release'), /HTTPS/)
    fs.writeFileSync(file, 'modified')
    assert.throws(() => generate(url), /不一致/)
  } finally {
    fs.rmSync(file, { force: true })
    fs.rmSync(file + '.sha256', { force: true })
    fs.rmdirSync(folder)
  }
})
