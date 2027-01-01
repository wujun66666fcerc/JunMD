import './qaRuntime.mjs'
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { releaseProfile, reportProfile } from './qaProfiles.mjs'
const qa = path.resolve('.build', 'qa')
const batch = process.send && process.env.JUNMD_QA_BATCH
export const root = batch && /^run-[a-zA-Z0-9]{6}\/\d+$/.test(batch) ? path.join(qa, batch) : qa
const owned = new Set()
const isolate = process.platform === 'win32' && process.env.JUNMD_TEST_ISOLATE !== '0'
fs.mkdirSync(root, { recursive: true })
// Simulate another editor on an existing file. Windows can deny opening
// it while a reader holds the handle. Never replay a partial write.
export async function rewriteSample(file, text, modified) {
  let fd
  for (let attempt = 0; ; attempt++) {
    try {
      fd = fs.openSync(file, 'r+')
      break
    } catch (error) {
      if (error.code !== 'EBUSY' || attempt === 5) throw error
      await delay(10 * 2 ** attempt)
    }
  }
  try {
    fs.ftruncateSync(fd)
    fs.writeFileSync(fd, text)
    if (modified !== undefined) fs.futimesSync(fd, new Date(modified), new Date(modified))
  } finally {
    fs.closeSync(fd)
  }
}
export async function traceGrip(page) {
  // Distinguish geometry failures from an interrupted OS pointer capture.
  await page.evaluate(() => {
    const trace = (window.gripTrace = [])
    for (const type of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'gotpointercapture',
      'lostpointercapture',
      'blur',
      'focus',
    ]) {
      window.addEventListener(
        type,
        (event) => {
          trace.push([
            type,
            event.clientX,
            event.clientY,
            event.buttons,
            event.pointerId,
            Math.round(event.timeStamp),
            event.target.className,
            document.hasFocus(),
            event.pointerType,
            event.isPrimary,
            event.target.hasPointerCapture?.(event.pointerId),
            document.visibilityState,
          ])
          if (trace.length > 20) trace.shift()
        },
        true,
      )
    }
  })
}
// Chromium owns the ephemeral port. Its previous endpoint can outlive the
// process on disk, including after an in-place upgrade. Wait for a new UUID.
function endpoint(home) {
  try {
    const file = path.join(home, 'WebView/EBWebView/DevToolsActivePort')
    const [port, route] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/)
    if (/^\d{1,5}$/.test(port) && /^\/devtools\/browser\/[\da-f-]{36}$/i.test(route))
      return 'ws://127.0.0.1:' + port + route
  } catch (error) {
    if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error.code)) throw error
  }
}
export async function launch(args = [], profile = 'profile', { tour = false } = {}) {
  // Persist only phase and process identifiers, never the user's document
  // name, contents or clipboard. Survives abrupt termination of Node itself.
  const phase = (event) =>
    fs.appendFileSync(
      path.join(qa, 'sessions.log'),
      [new Date().toISOString(), path.basename(process.argv[1] || 'node'), process.pid, event].join(' ') +
        '\n',
    )
  phase('launch ' + process.version + ' libuv ' + process.versions.uv)
  const home = path.join(root, profile)
  const folder = path.join(home, 'WebView')
  const profiles = []
  if (!process.env.JUNMD_QA_KEEP_WEBVIEW && !fs.existsSync(folder)) owned.add(folder)
  // Unrelated scenarios start with onboarding already seen, like a returning reader.
  const marker = path.join(home, 'tour-version')
  if (!tour && !fs.existsSync(marker)) {
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(marker, JSON.parse(fs.readFileSync('package.json', 'utf8')).version)
  }
  let previous = endpoint(home)
  const child = spawn(process.env.JUNMD_TEST_EXE || path.resolve('.build/app/JunMD.exe'), args, {
    env: {
      ...process.env,
      JUNMD_PROFILE: home,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-port=0' +
        (isolate
          ? ' --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows'
          : ''),
    },
    stdio: 'ignore',
  })
  phase('spawned app ' + child.pid)
  let spawnError
  child.once('error', (error) => {
    spawnError = error
    phase('spawn failed ' + error.code)
  })
  child.once('exit', (code, signal) => phase('app ' + child.pid + ' exited ' + (signal ?? code)))
  async function connect(restart = false) {
    phase(restart ? 'waiting for restarted WebView' : 'waiting for WebView')
    const until = Date.now() + (restart ? 30000 : 15000)
    while (Date.now() < until) {
      if (spawnError) throw spawnError
      if (!restart && (child.exitCode !== null || child.signalCode))
        throw Error('App exited with ' + (child.signalCode ?? child.exitCode))
      const url = endpoint(home)
      if (url && url !== previous) {
        phase('connecting to WebView')
        const connected = await chromium.connectOverCDP(url, { timeout: 8000 })
        if (owned.has(folder)) {
          const report = await reportProfile(connected, folder)
          if (process.send) process.send(report)
          else profiles.push(report)
        }
        previous = url
        phase('connected to WebView')
        return connected
      }
      await delay(50)
    }
    throw Error('Timed out waiting for a fresh WebView endpoint')
  }
  let browser, page
  const errors = []
  try {
    browser = await connect()
    const ctx = browser.contexts()[0]
    for (let i = 0; i < 50 && !page; i++) {
      page = ctx.pages().find((p) => p.url().includes('junmd.test'))
      if (!page) await delay(100)
    }
    if (!page) throw Error('No main frame')
    phase('main frame ready')
    page.on('crash', () => phase('WebView renderer crashed'))
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text().slice(0, 300))
    })
    page.setDefaultTimeout(3500)
    // A visible DOM node can precede activation of Chromium's first surface.
    // Wait for a compositor frame, without focusing the window or retrying input.
    await page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 }, timeout: 8000 })
    const rpc = (op, params = {}) =>
      page.evaluate(
        ({ op, params }) =>
          new Promise((ok, bad) => {
            const id = Math.ceil(1e8 * Math.random())
            const listener = ({ data }) => {
              if (data.id === id) {
                chrome.webview.removeEventListener('message', listener)
                if (data.error) bad(Error(data.error))
                else ok(data.result)
              }
            }
            chrome.webview.addEventListener('message', listener)
            chrome.webview.postMessage({ id, op, ...params })
          }),
        { op, params },
      )
    const shot = async (name) => {
      await delay(350)
      await page.screenshot({ path: path.join(qa, name + '.png') })
    }
    const releaseLocal = async () => {
      if (process.send || process.env.JUNMD_QA_KEEP_WEBVIEW || !profiles.length) return
      const pending = profiles.splice(0)
      for (const report of pending) await releaseProfile(report)
    }
    const quit = async (crash = false) => {
      phase(crash ? 'simulate interruption' : 'test cleanup')
      if (child.exitCode === null) {
        if (crash) child.kill()
        else await page.evaluate(() => chrome.webview.postMessage({ op: 'exit', id: 0 })).catch(() => {})
      }
      await browser.close().catch(() => {})
      for (let i = 0; i < 30 && child.exitCode === null; i++) await delay(100)
      if (child.exitCode === null) child.kill()
      await releaseLocal()
    }
    return {
      page,
      child,
      browser,
      ctx,
      delay,
      rpc,
      errors,
      shot,
      quit,
      reconnect: (sameBrowser = false) =>
        sameBrowser ? chromium.connectOverCDP(previous, { timeout: 8000 }) : connect(true),
    }
  } catch (e) {
    if (child.pid && child.exitCode === null) child.kill()
    if (browser) await browser.close()
    if (!process.send && !process.env.JUNMD_QA_KEEP_WEBVIEW && profiles.length) {
      for (const report of profiles.splice(0)) await releaseProfile(report)
    }
    throw e
  }
}
