import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const worker = readFileSync('.build/app/ui/formatWorker.js', 'utf8')
let reply
globalThis.self = { postMessage: (r) => (reply = r) }
await import('data:text/javascript;base64,' + Buffer.from(worker).toString('base64'))
for (const [parser, code] of [
  ['babel', 'const node=<p>hello</p>'],
  ['typescript', 'const node: JSX.Element=<span>hi</span>'],
  ['json', '{"hello": 3}'],
  ['json5', '{a:  2,}'],
  ['jsonc', '{ // comment\n"array":[1,2] }'],
  ['css', '.rule{margin:2px;}'],
  ['less', '@font-size:12px;.box{font-size:@font-size;}'],
  ['scss', '$font-size:12px;.box{font-size:$font-size;}'],
  ['html', '<p   class = "talk" >你好</p>'],
  ['yaml', 'a:     1'],
]) {
  await self.onmessage({ data: { parser, code } })
  assert.ok(!reply.error, parser + ' ' + reply.error)
  assert.equal(typeof reply.text, 'string')
  assert.ok(reply.text.endsWith('\n'))
  const formatted = reply.text
  await self.onmessage({ data: { parser, code: formatted } })
  assert.equal(reply.text, formatted)
  console.log('PASS', parser, formatted.split('\n')[0])
}
