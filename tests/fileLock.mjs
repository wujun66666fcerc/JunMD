import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

// A separate test process can race ReplaceFile between the two renames.
const replacing = (error) => error.code === 'EBUSY' || error.code === 'ENOENT'

// Inspect a checkpoint immediately after the UI reports success. Only
// retry the open, never wait for different contents or read the backup.
export function readCheckpoint(file) {
  for (let ms = 1; ; ms *= 2) {
    try {
      return fs.readFileSync(file, 'utf8')
    } catch (error) {
      if (!replacing(error) || ms > 8) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    }
  }
}

// For scheduled writes, wait for an expected state. A readable primary
// must always be valid JSON.
export async function waitForWorkspace(file, ready) {
  const deadline = performance.now() + 6000
  do {
    let json
    try {
      json = fs.readFileSync(file, 'utf8')
    } catch (e) {
      if (!replacing(e)) throw e
    }
    if (json !== undefined) {
      const workspace = JSON.parse(json)
      if (ready(workspace)) return workspace
    }
    await delay(40)
  } while (performance.now() < deadline)
  throw Error('Workspace did not reach the expected state')
}

export async function lockSample(target, shared = false) {
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      '$ErrorActionPreference="Stop";$f=[IO.File]::Open($env:JUNMD_LOCK_SAMPLE,"Open","Read",$env:JUNMD_LOCK_SHARE);try{[Console]::WriteLine("ready");[Console]::ReadLine()|Out-Null}finally{$f.Dispose()}',
    ],
    {
      windowsHide: true,
      env: { ...process.env, JUNMD_LOCK_SAMPLE: target, JUNMD_LOCK_SHARE: shared ? 'Read' : 'None' },
    },
  )
  const done = once(child, 'exit')
  await Promise.race([
    once(child.stdout, 'data'),
    done.then(() => {
      throw Error('sample lock failed')
    }),
  ])
  return async () => {
    if (!child.stdin.writableEnded) child.stdin.end('\n')
    await done
  }
}
