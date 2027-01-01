import assert from 'node:assert/strict'
import test from 'node:test'
import { expandBlockPrefix } from '../src/writing.ts'

test('expandBlockPrefix pulls heading prefix when selection crosses line end', () => {
  const doc = '### Redis持久化\n\n> 正文'
  assert.equal(expandBlockPrefix(doc, 4, doc.length, true), 0)
  assert.equal(expandBlockPrefix(doc, 4, 13, false), 0)
  // Single-line heading edit keeps prefix intact.
  assert.equal(expandBlockPrefix(doc, 4, 12, false), 4)
  assert.equal(expandBlockPrefix(doc, 6, 12, false), 6)
})

test('expandBlockPrefix pulls blockquote and list prefixes on full or cross-block cuts', () => {
  const quote = '> 第一行\n> 第二行'
  assert.equal(expandBlockPrefix(quote, 2, quote.length, false), 0)
  // Partial blockquote edit keeps '> '.
  assert.equal(expandBlockPrefix(quote, 2, quote.length - 1, false), 2)
  // Cross-block selection always pulls outer quote/list prefix.
  assert.equal(expandBlockPrefix(quote, 2, quote.length - 1, true), 0)

  const list = '- 项一\n- 项二'
  assert.equal(expandBlockPrefix(list, 2, list.length, false), 0)
  assert.equal(expandBlockPrefix(list, 2, 7, false), 2)

  const task = '- [ ] 待办一\n- [x] 待办二'
  assert.equal(expandBlockPrefix(task, 6, task.length, false), 0)

  const nestedQuoteHead = '> ### 嵌套标题\n> 正文'
  assert.equal(expandBlockPrefix(nestedQuoteHead, 6, nestedQuoteHead.length, true), 0)
})

test('expandBlockPrefix leaves normal prose and indented lines untouched', () => {
  const prose = '普通段落\n第二行'
  assert.equal(expandBlockPrefix(prose, 2, prose.length, true), 2)

  const ordered = '1. 第一项\n2. 第二项'
  assert.equal(expandBlockPrefix(ordered, 3, ordered.length, false), 0)

  // Starting at line start is a no-op.
  assert.equal(expandBlockPrefix('### 标题\n正文', 0, 10, true), 0)

  // Arbitrary prefix text is untouched.
  assert.equal(expandBlockPrefix('###标签\n正文', 3, 8, true), 3)
})
