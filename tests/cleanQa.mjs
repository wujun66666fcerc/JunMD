import fs from 'node:fs'
import path from 'node:path'

const buildDir = path.resolve('.build')
const keepDirs = new Set(['app', 'cloud-app', 'wv', 'inno', 'npm', 'qa-node'])
const keepFiles = new Set([
  'MicrosoftEdgeWebview2Setup.exe',
  'wv.zip',
  'inno.zip',
  'icon.ico',
  'Version.cs',
  'wizard.bmp',
])

function dirSize(target) {
  let total = 0
  try {
    const stat = fs.lstatSync(target)
    if (!stat.isDirectory()) return stat.size
    if (stat.isSymbolicLink()) return 0
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(target, entry.name)
      total += entry.isDirectory() ? dirSize(full) : fs.lstatSync(full).size
    }
  } catch {
    return 0
  }
  return total
}

function cleanEntry(target, stats) {
  try {
    const stat = fs.lstatSync(target)
    const size = stat.isDirectory() && !stat.isSymbolicLink() ? dirSize(target) : stat.size
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
    stats.removed++
    stats.bytes += size
  } catch (error) {
    if (error.code === 'ENOENT') return
    stats.skipped++
  }
}

const stats = { removed: 0, skipped: 0, bytes: 0 }
if (fs.existsSync(buildDir)) {
  const qaDir = path.join(buildDir, 'qa')
  if (fs.existsSync(qaDir)) {
    for (const entry of fs.readdirSync(qaDir)) cleanEntry(path.join(qaDir, entry), stats)
    if (fs.readdirSync(qaDir).length === 0) fs.rmSync(qaDir, { recursive: true, force: true })
  }
  for (const entry of fs.readdirSync(buildDir, { withFileTypes: true })) {
    if (entry.name === 'qa') continue
    if (entry.isDirectory() ? keepDirs.has(entry.name) : keepFiles.has(entry.name)) continue
    cleanEntry(path.join(buildDir, entry.name), stats)
  }
}

const mb = (stats.bytes / 1024 / 1024).toFixed(1)
console.log(`clean:qa removed ${stats.removed} entries (${mb} MB), skipped ${stats.skipped}`)
