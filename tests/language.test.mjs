import {
  suggestions,
  detectLanguage,
  setLanguage,
  pasteInFence,
  eraseEmptyFence,
  pasteDiagramLine,
} from '../src/codeLanguage.ts'
import { diagramError } from '../src/diagramError.ts'
import test from 'node:test'
import assert from 'node:assert/strict'

const replace = (s, op) => s.slice(0, op.from) + op.text + s.slice(op.to)
test('An unclosed fence owns the final newline, including when a paste widens the marker', () => {
  const src = '~~~js\nx\n'
  const paste = (text) => replace(src, pasteInFence(src, 0, src.length, src.length, src.length, text))
  assert.equal(paste('y'), src + 'y')
  assert.equal(paste('~~~\nz'), '~~~~js\nx\n~~~\nz')
  const closed = src + '~~~\n'
  assert.equal(pasteInFence(closed, 0, closed.length, src.length, src.length, 'y'), undefined)
})
test('Mermaid diagnostics never invent a line and handle EOF on a synthetic newline', () => {
  const raw = 'flowchart TD\nA -->'
  assert.deepEqual(diagramError(raw, new Error("Parse error on line 3:\nExpecting 'NODE', got 'EOF'")), {
    line: 2,
    reason: '图表在语句完成前结束，请检查括号、引号和箭头后面的节点。',
  })
  assert.equal(diagramError(raw, new Error('render stopped')).line, undefined)
  assert.equal(diagramError('%% 注释\nabc', new Error('No diagram type detected')).line, 2)
})
test('a single fenced graph survives paste, preserving metadata and following prose', () => {
  const graph = 'graph LR\nA --> B',
    full = '~~~mermaid\n' + graph + '\n~~~'
  assert.equal(pasteDiagramLine(graph, 0).text, full)
  assert.equal(pasteDiagramLine(full, 0).text, full)
  assert.equal(
    pasteDiagramLine(full.replace('mermaid', 'mermaid title="图"'), 0).text,
    full.replace('mermaid', 'mermaid title="图"'),
  )
  const empty = '~~~\n\n~~~'
  assert.equal(replace(empty, pasteInFence(empty, 0, empty.length, 4, 4, full)), full)
  assert.equal(pasteDiagramLine(full + '\n\n下一张\n\n' + full, 0), undefined)
})
test('Mermaid aliases and paste require a diagram, preserve an explicit language', () => {
  for (const q of ['Mermaid', 'mer', '图表', '流程图', 'mermaid 流程图'])
    assert.equal(suggestions(q)[0]?.id, 'mermaid')
  const graph = 'flowchart LR\nA["1<br/>cur"] --> B'
  for (const value of [
    graph,
    '%% 说明\ngraph TD; A-->B',
    'sequenceDiagram\n甲->>乙: 你好',
    'classDiagram\nclass A',
    'stateDiagram-v2\n[*] --> A',
    'pie title 任务\n"完成" : 3',
  ])
    assert.equal(detectLanguage(value), 'mermaid', value)
  for (const value of [
    'graph theory\nA-->B',
    'flowchart LR',
    'flowchart LR\n下面介绍',
    'sequenceDiagram 是什么',
    'A --> B',
    'pie recipe\nAdd: 1',
  ])
    assert.equal(detectLanguage(value), 'text', value)
  for (const lang of ['text', 'js', 'mermaid', '']) {
    const s = '~~~' + lang + '\n\n~~~',
      at = s.indexOf('\n') + 1
    assert.equal(
      replace(s, pasteInFence(s, 0, s.length, at, at, graph)),
      '~~~' + (lang || 'mermaid') + '\n' + graph + '\n~~~',
    )
  }
})
test('Backspace removes only a complete empty fence from inside the body', () => {
  for (const src of ['~~~\n~~~', '~~~\n\n~~~', '~~~text\n  \n\t\n~~~', '   ````mermaid\n\n   ````']) {
    const text = '前文\n\n' + src + '\n\n后文',
      at = text.indexOf('\n', 4) + 1
    const block = { type: 'fence', from: 4, to: 4 + src.length + 1 }
    const op = eraseEmptyFence(text, block, at, at)
    assert.equal(replace(text, op), '前文\n\n\n\n后文')
    assert.equal(op.undoCaret, at)
    assert.equal(eraseEmptyFence(text, block, at, at + 1), undefined)
    assert.equal(eraseEmptyFence(text, block, 4, 4), undefined)
    assert.equal(eraseEmptyFence(text, block, block.to - 1, block.to - 1), undefined)
  }
  for (const src of ['~~~\n\nx\n~~~', '~~~\n \n', '~~~\n\n```', '~~~~\n\n~~~', '~~~\n\u200b\n~~~']) {
    const at = src.indexOf('\n') + 1
    assert.equal(eraseEmptyFence(src, { type: 'fence', from: 0, to: src.length }, at, at), undefined)
  }
})
test('language names, aliases, custom ids and invalid input', () => {
  assert.deepEqual(
    suggestions('J')
      .slice(0, 3)
      .map((i) => i.id),
    ['js', 'java', 'json'],
  )
  for (const [q, id] of [
    ['c#', 'csharp'],
    ['C++', 'cpp'],
    ['py', 'python'],
    ['JS', 'js'],
    ['shell', 'bash'],
    ['文本', 'text'],
    ['My-Code', 'my-code'],
  ])
    assert.equal(suggestions(q)[0].id, id)
  for (const q of ['<a>', '~', 'x\ny', 'a b', 'x'.repeat(50)]) assert.deepEqual(suggestions(q), [])
})
test('paste classification uses local language clues and plain text fallback', () => {
  for (const [id, src] of Object.entries({
    js: 'const add = (x, y) => x + y;',
    ts: 'let i: number = 0;',
    python: 'def f(x):\n    return x*x',
    java: 'public class Hi { public static void main(String[] args) { System.out.println("ok"); } }',
    json: '{"k":[1,true]}',
    sql: 'SELECT * FROM items;',
    go: 'package main\nfunc main() {}',
    c: '#include <stdio.h>',
    cpp: '#include <iostream>',
    csharp: 'using System;\nclass Test {}',
    rust: 'fn main(){ println!("hello"); }',
    powershell: 'Get-ChildItem -File',
    bash: '#!/bin/bash\necho hi',
    html: '<div>好</div>',
    css: '.item { color: red; }',
    xml: '<?xml version="1.0"?>',
    yaml: 'name: me\npath: ./dir',
    php: '<?php echo 1;',
  }))
    assert.equal(detectLanguage(src), id)
  for (const src of [
    '',
    '待完成的工作\n- 测试\n- 提交',
    '这是一段 Java 和 Python 的比较',
    'https://example.org/x.png',
    '只是一段示例文字。'.repeat(20000),
  ])
    assert.equal(detectLanguage(src), 'text')
})
test('fence metadata and indentation survive edits; paste cannot escape its container', () => {
  const s = '  ~~~~  js title="开发"\n  x\n  ~~~~\n'
  assert.equal(replace(s, setLanguage(s, 0, 'ts')), s.replace(' js ', ' ts '))
  const empty = '~~~\n\n~~~\n'
  const change = (value) => replace(empty, pasteInFence(empty, 0, empty.length, 4, 4, value))
  assert.equal(change('hello\n~~~\nend'), '~~~~text\nhello\n~~~\nend\n~~~~\n')
  assert.equal(change('console.log(1)'), '~~~js\nconsole.log(1)\n~~~\n')
  const fixed = '~~~java\n\n~~~'
  assert.equal(
    replace(fixed, pasteInFence(fixed, 0, fixed.length, 8, 8, 'print(42)')),
    '~~~java\nprint(42)\n~~~',
  )
  const two = '~~~\n~~~'
  assert.equal(replace(two, pasteInFence(two, 0, two.length, 4, 4, 'print(2)')), '~~~python\nprint(2)\n~~~')
  assert.equal(pasteInFence(two, 0, two.length, 3, 3, 'abc'), undefined)
  assert.equal(pasteInFence(two, 0, two.length, 4, 6, 'abc'), undefined)
})
