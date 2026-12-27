import { spawn } from 'node:child_process'
import { once } from 'node:events'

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
