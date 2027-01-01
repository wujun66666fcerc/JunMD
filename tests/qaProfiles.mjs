import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function identify(folder, pids) {
  const info = fs.lstatSync(folder, { bigint: true })
  return { folder, identity: [info.dev, info.ino, info.birthtimeNs].join(':'), pids }
}

// A runtime without process diagnostics can still run the test. An incomplete
// report vetoes cleanup even when the same profile had a successful first run.
export async function reportProfile(browser, folder) {
  let session
  try {
    session = await browser.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    if (processInfo.some((p) => p.type === 'browser'))
      return identify(
        folder,
        processInfo.map((p) => p.id),
      )
  } catch {
    // Retain unverified profiles.
  } finally {
    await session?.detach().catch(() => {})
  }
  return { folder, pids: [] }
}

function running(pid) {
  try {
    process.kill(pid, 0) // Existence check only.
    return true
  } catch (error) {
    return error.code !== 'ESRCH'
  }
}

function ordinary(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) return false
    if (entry.isDirectory() && !ordinary(path.join(folder, entry.name))) return false
  }
  return true
}

// Remove one verified WebView directory after its recorded processes stop.
// Never follow a junction or touch anything outside .build/qa.
export async function releaseProfile(report, wait = 8500) {
  const { folder, identity, pids } = report ?? {}
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || path.basename(folder) !== 'WebView') return false
  if (!Array.isArray(pids) || !pids.length || pids.some((id) => !Number.isInteger(id) || id <= 0)) return false
  const qaRoot = path.resolve('.build', 'qa')
  const rel = path.relative(qaRoot, folder)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false
  const busy = () => pids.some(running)
  const until = Date.now() + wait
  while (Date.now() < until && busy()) await delay(150)
  if (busy()) return false
  try {
    const canonicalRoot = fs.realpathSync.native(qaRoot)
    const expected = path.join(canonicalRoot, rel)
    if (fs.realpathSync.native(folder) !== expected || fs.lstatSync(folder).isSymbolicLink()) return false
    if (!ordinary(folder) || identify(folder, []).identity !== identity) return false
    fs.rmSync(folder, { recursive: true })
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('QA browser data retained', error.code)
    return false
  }
}

// One fresh directory per editor suite. Never discover or recycle old
// sessions by scanning .build, and never follow a junction out of the suite.
export function auditProfiles() {
  const base = path.resolve('.build', 'qa')
  fs.mkdirSync(base, { recursive: true })
  const root = fs.mkdtempSync(path.join(base, 'run-'))
  const canonical = path.join(fs.realpathSync.native('.'), path.relative('.', root))
  const sessions = new Map()
  function remember(report) {
    const { folder, identity, pids } = report ?? {}
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || path.basename(folder) !== 'WebView') return
    const name = path.relative(root, folder)
    if (!name || name.startsWith('..') || path.isAbsolute(name)) return
    const item = sessions.get(folder) ?? { identity, pids: new Set() }
    if (
      item.identity !== identity ||
      !Array.isArray(pids) ||
      !pids.length ||
      pids.some((id) => !Number.isInteger(id) || id <= 0)
    )
      item.keep = true
    else for (const pid of pids) item.pids.add(pid)
    sessions.set(folder, item)
  }
  async function release(wait = 8500) {
    const pending = [...sessions].filter(([, entry]) => !entry.keep)
    const busy = ({ pids }) => [...pids].some(running)
    const until = Date.now() + wait
    while (Date.now() < until && pending.some(([, entry]) => busy(entry))) await delay(150)
    let removed = 0
    for (const [folder, entry] of pending) {
      if (busy(entry)) continue
      try {
        const expected = path.join(canonical, path.relative(root, folder))
        if (fs.realpathSync.native(folder) !== expected || fs.lstatSync(folder).isSymbolicLink()) continue
        if (!ordinary(folder) || identify(folder, []).identity !== entry.identity) continue
        fs.rmSync(folder, { recursive: true })
        sessions.delete(folder)
        removed++
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('QA browser data retained', error.code)
      }
    }
    return removed
  }
  return { root, remember, release }
}
