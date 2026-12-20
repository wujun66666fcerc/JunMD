import test from 'node:test'
import assert from 'node:assert/strict'
import { moveMedia, movedOffset, reverseMove } from '../src/mediaMove.ts'

test('same-row moves preserve every other source position and invert on undo', () => {
  const token = '$a+b$'
  for (let from = 0; from <= 10; from++) {
    const rest = '0123456789'
    const text = rest.slice(0, from) + token + rest.slice(from)
    for (let at = 0; at <= text.length; at++) {
      const result = moveMedia(text, from, token, at, true)
      if (at >= from && at <= from + token.length) {
        assert.equal(result, undefined)
        continue
      }
      assert.equal(result.text.replace(token, ''), rest)
      assert.equal(result.text.slice(result.move.to, result.caret), token)
      assert.equal(result.move.to, at < from ? at : at - token.length)
      const reverse = reverseMove(result.move)
      for (let i = 0; i < text.length; i++) {
        if (i > from && i < from + token.length) continue
        const target = movedOffset(i, result.move)
        assert.equal(result.text[target], text[i])
        assert.equal(movedOffset(target, reverse), i)
      }
    }
  }
})
test('standalone pictures can reach an adjacent line start, a preceding line end, and empty ordered items', () => {
  const p = '![图](a.png)'
  for (const [text, dest, expected] of [
    [p + '\n下一行', p.length + 1, p + '下一行'],
    [p + '\n\n下一行', p.length + 2, '\n' + p + '下一行'],
    ['第一行\n\n' + p, 3, '第一行' + p + '\n'],
    ['第一行\n' + p, 3, '第一行' + p],
    ['1. \n\n' + p, 3, '1. ' + p + '\n'],
    ['1. ' + p + '\n2. ', '1. \n2. '.length + p.length, '1. \n2. ' + p],
  ])
    assert.equal(moveMedia(text, text.indexOf(p), p, dest, true).text, expected)
})
test('moving between text and any blank row is reversible without spending blank lines', () => {
  for (const token of ['![图](a.png)', '$x*y$']) {
    for (const line of ['甲' + token + '乙', '- ' + token, '  1. ' + token + '后']) {
      for (const original of [line + '\n\n\n\n尾', '开头\n\n\n\n' + line]) {
        for (const blank of original.matchAll(/\n(?=\n)/g)) {
          const from = original.indexOf(token)
          const out = moveMedia(original, from, token, blank.index + 1, true)
          const back = moveMedia(
            out.text,
            out.move.to,
            token,
            out.text.indexOf(line.replace(token, '')) + line.indexOf(token),
            true,
          )
          assert.equal(back.text, original)
        }
      }
    }
  }
})
test('moving to a table escapes size syntax without shifting unrelated formula and heading anchors', () => {
  const p = '![图|120](a.png)'
  const text = p + '\n\n$x$\n\n| 表 |\n| --- |\n| 值 |\n\n# 最后'
  const result = moveMedia(text, 0, p, text.indexOf('值'), true, p.replace('|', '\\|'))
  for (const key of ['$x$', '# 最后']) {
    const at = text.indexOf(key),
      to = result.text.indexOf(key)
    assert.equal(movedOffset(at, result.move), to)
    assert.equal(movedOffset(to, reverseMove(result.move)), at)
  }
})
