// Mermaid's grammars report one-based lines in the diagram, sometimes on
// the synthetic newline just after EOF. Never display parser output as HTML.
export function diagramError(raw: string, failure: unknown) {
  const lines = raw.split('\n')
  const msg = failure instanceof Error ? failure.message : String(failure)
  const reported = Number(msg.match(/\bline\s+(\d+)/i)?.[1])
  const eof = reported === lines.length + 1
  const line = eof ? lines.length : reported > 0 && reported <= lines.length ? reported : undefined
  if (/No diagram type detected/i.test(msg)) {
    const start = lines.findIndex((s) => s.trim() && !s.trimStart().startsWith('%%'))
    return {
      line: start < 0 ? undefined : start + 1,
      reason: '无法识别图表类型，请检查开头的 flowchart LR 或 sequenceDiagram 等声明。',
    }
  }
  if (/^Lexical error/i.test(msg)) return { line, reason: '有无法识别的字符，请检查符号、引号和节点标签。' }
  if (/^Parse error/i.test(msg)) {
    const got = msg.match(/,\s*got '([^'\n]+)'/)?.[1]
    if (eof || got === 'EOF' || got === '1')
      return { line, reason: '图表在语句完成前结束，请检查括号、引号和箭头后面的节点。' }
    if (/ARROW/.test(msg) && /^sequenceDiagram\b/.test(raw.trim()))
      return { line, reason: '时序消息缺少有效箭头或接收方，例如 A->>B: 消息。' }
    return {
      line,
      reason: '语法不完整' + (got ? '，遇到意外标记 ' + got : '') + '，请检查这一行和上一行的连接符与括号。',
    }
  }
  return { line, reason: msg.split('\n')[0].slice(0, 240) || '无法绘制图表，请检查源码。' }
}
