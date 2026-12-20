import type { Edit } from './writing'

const names = [
  ['text', '纯文本', 'txt plaintext 文本'],
  ['mermaid', 'Mermaid 流程图', '流程图 图表 时序图 flowchart'],
  ['js', 'JavaScript', 'javascript mjs cjs'],
  ['java', 'Java'],
  ['ts', 'TypeScript', 'typescript mts cts'],
  ['python', 'Python', 'py'],
  ['json', 'JSON'],
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['sql', 'SQL'],
  ['bash', 'Bash', 'sh shell zsh'],
  ['powershell', 'PowerShell', 'ps1'],
  ['c', 'C'],
  ['cpp', 'C++', 'c++'],
  ['csharp', 'C#', 'cs c#'],
  ['go', 'Go', 'golang'],
  ['rust', 'Rust', 'rs'],
  ['yaml', 'YAML', 'yml'],
  ['xml', 'XML'],
  ['jsx', 'JSX'],
  ['tsx', 'TSX'],
  ['jsonc', 'JSONC'],
  ['json5', 'JSON5'],
  ['scss', 'SCSS'],
  ['less', 'Less'],
  ['php', 'PHP'],
  ['ruby', 'Ruby', 'rb'],
  ['swift', 'Swift'],
  ['kotlin', 'Kotlin', 'kt'],
  ['lua', 'Lua'],
  ['r', 'R'],
  ['dart', 'Dart'],
  ['scala', 'Scala'],
  ['vue', 'Vue'],
  ['dockerfile', 'Dockerfile'],
  ['toml', 'TOML'],
  ['ini', 'INI'],
  ['diff', 'Diff'],
  ['markdown', 'Markdown', 'md'],
  ['latex', 'LaTeX', 'tex'],
].map(([id, title, aliases = '']) => ({ id, title, keys: [id, title.toLowerCase(), ...aliases.split(' ')] }))

export function suggestions(input: string) {
  const q = input.trim().toLowerCase()
  if (!q) return names
  const matches = names.filter((item) => item.keys.some((k) => k.startsWith(q)))
  const exact = matches.find((item) => item.keys.includes(q))
  if (exact) return [exact, ...matches.filter((v) => v !== exact)]
  if ((!matches.length || q.length > 1) && /^[a-z0-9_][a-z0-9_+#.-]{0,47}$/i.test(q))
    return [...matches, { id: q, title: '使用自定义语言', keys: [q] }]
  return matches
}

// A heading or an isolated arrow in prose is not enough to opt into rendering.
export function diagramSource(source: string) {
  const s = source
    .slice(0, 8192)
    .replace(/^[ \t]*%%[^\n]*$/gm, '')
    .trim()
  const sep = s.search(/[\n;]/)
  if (sep < 0) return false
  const [kind, ...args] = s.slice(0, sep).trim().split(/\s+/)
  const option = args.join(' '),
    body = s.slice(sep + 1)
  if (kind === 'graph' || kind === 'flowchart')
    return /^(?:TB|TD|BT|RL|LR)$/.test(option) && /-->|---|==>|-\.->|--[ox]|\w[([{]/.test(body)
  if (kind === 'pie') return /^(?:showData\b|title\b|$)/.test(option) && /"[^"\n]+"\s*:\s*\d/.test(body)
  if (option) return false
  switch (kind) {
    case 'sequenceDiagram':
      return /(?:--?|<<--?)(?:>>?|x|\))[-+]?[^:\n]{1,256}:|^[ \t]*(?:participant|actor)\s+\S/m.test(body)
    case 'stateDiagram':
    case 'stateDiagram-v2':
      return /-->|\bstate\s+\S/.test(body)
    case 'classDiagram':
      return /\bclass\s+\S|<\|--|-->|--\|>/.test(body)
    case 'erDiagram':
      return /[|o}][|o}]--[|o{][|o{]|\w+\s*\{/.test(body)
    case 'gantt':
      return /^\s*(?:dateFormat|section|axisFormat)\s+\S/m.test(body)
    case 'gitGraph':
      return /^\s*(?:commit|branch|checkout|merge)\b/m.test(body)
    case 'mindmap':
      return /^\s*root[(\[{]/.test(body)
    case 'journey':
    case 'timeline':
      return /^\s*(?:title|section)\s+\S/m.test(body) && body.includes(':')
    default:
      return false
  }
}

// Only look at a bounded prefix on paste. Require language-specific syntax:
// ordinary prose, ambiguous fragments and URLs are still plain text.
export function detectLanguage(source: string) {
  const s = source.slice(0, 8192).trim()
  if (!s) return 'text'
  if (diagramSource(s)) return 'mermaid'
  if (/^[{[]/.test(s) && source.length <= 100_000) {
    try {
      JSON.parse(source)
      return 'json'
    } catch {
      /* May be a JS object. */
    }
  }
  if (/^<\?xml\b/i.test(s)) return 'xml'
  if (/^<\?php\b/i.test(s)) return 'php'
  if (
    /^(?:<!doctype html|<(?:html|div|span|script|body|head|img|section|p|h[1-6]|a|ul|table|button)\b)/i.test(
      s,
    )
  )
    return 'html'
  if (
    /^#![^\n]*\bpython[\d.]*\b|^(?:async\s+)?def\s+\w+\s*\([^)]*\)\s*(?:->[^:\n]+)?:|^from\s+[\w.]+\s+import\s|^print\s*\(|^import\s+\w+(?:\.\w+)*(?:\s+as\s+\w+)?[ \t]*$|^if __name__\s*==/m.test(
      s,
    )
  )
    return 'python'
  if (
    /\b(?:System\.out\.print\w*|public\s+static\s+void\s+main|import\s+java\.|public\s+(?:final\s+)?class\s+\w+)/.test(
      s,
    ) &&
    !/\busing System\b/.test(s)
  )
    return 'java'
  if (/\busing System\b|Console\.Write(?:Line)?\(/.test(s)) return 'csharp'
  if (/\bstd::\w+|^#include\s*[<"](?:iostream|vector|string|algorithm|bits\/)/m.test(s)) return 'cpp'
  if (/^#include\s*[<"][^>\n"]+\.h[>"]|\bint\s+main\s*\(/m.test(s)) return 'c'
  if (/^package\s+\w+\s*(?:import|func)\b|^func\s+\w+\s*\(|\bfmt\.Print/m.test(s)) return 'go'
  if (/^(?:pub\s+)?fn\s+\w+\s*\(|\b(?:println!|let mut )/m.test(s)) return 'rust'
  if (
    /^(?:--[^\n]*\n\s*)*(?:SELECT\b[^;]*\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b|CREATE\s+TABLE\b)/i.test(
      s,
    )
  )
    return 'sql'
  if (
    /^(?:export\s+)?(?:interface\s+\w+\s*[<{]|type\s+\w+\s*=|(?:const|let|var)\s+\w+\s*:\s*[\w{])|[,(]\s*\w+\s*:\s*(?:string|number|boolean|unknown|any)\b/m.test(
      s,
    )
  )
    return 'ts'
  if (
    /^(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function(?:\s+\w+)?\s*\(|(?:const|let|var)\s+[\w$]+\s*=|import\s+.+\s+from\s+['"])|\b(?:console\.(?:log|error|warn)|document\.(?:querySelector|getElementById))\s*\(|\)\s*=>/m.test(
      s,
    )
  )
    return 'js'
  if (/^#![^\n]*\b(?:pwsh|powershell)\b|^(?:Get|Set|Write|Remove|New|Invoke|Start|Test)-[A-Z]\w+/m.test(s))
    return 'powershell'
  if (/^#![^\n]*\b(?:bash|sh|zsh)\b|^(?:export\s+\w+=|echo\s+['"$]|sudo\s+\w)/m.test(s)) return 'bash'
  if (/^[.#a-zA-Z][^{}\n]*\{\s*[-\w]+\s*:[^{}]+\}/.test(s)) return 'css'
  if (/^(?:---\s+)?[\w.-]+:[ \t]+[^\n]*\n\s*[\w.-]+:[ \t]/.test(s)) return 'yaml'
  return 'text'
}

export function fenceHeader(src: string, start: number) {
  const eol = src.indexOf('\n', start)
  const end = eol === -1 ? src.length : eol
  const match = src.slice(start, end).match(/^( {0,3})(\x60{3,}|~{3,})([ \t]*)(\S*)/)
  if (!match) return
  const [, indent, marker, , lang] = match
  const to = start + match[0].length
  return { start, indent, marker, from: to - lang.length, to, lang, body: end + 1 }
}

// Keep fence spelling, indentation, trailing options and body intact. When
// there was no line between the two fences, create a real editable line.
export function setLanguage(src: string, start: number, id: string): Edit | undefined {
  const h = fenceHeader(src, start)
  if (!h) return
  const next = src.indexOf('\n', h.body)
  const line = src.slice(h.body, next < 0 ? src.length : next).trim()
  const empty = h.body > src.length || (line.startsWith(h.marker) && !line.replaceAll(h.marker[0], ''))
  const at = h.body + id.length - h.lang.length
  if (empty)
    return {
      from: h.from,
      to: Math.min(src.length, h.body),
      text: id + src.slice(h.to, h.body) + (h.body > src.length ? '\n\n' + h.marker : '\n'),
      caret: at,
    }
  return { from: h.from, to: h.to, text: id, caret: at }
}

export function fenceBody(src: string, start: number, end: number) {
  const h = fenceHeader(src, start)
  if (!h || h.body > end) return
  const markerEnd = end - Number(src[end - 1] === '\n')
  const last = src.lastIndexOf('\n', markerEnd - 1) + 1
  const close = src.slice(last, markerEnd)
  const closed =
    last >= h.body &&
    /^ {0,3}[\x60~]+[ \t]*$/.test(close) &&
    close.trim().startsWith(h.marker) &&
    !close.trim().replaceAll(h.marker[0], '')
  const adjacent = closed && last === h.body
  const tail = closed ? markerEnd : end
  const limit = adjacent ? last : closed ? last - 1 : tail
  return { h, tail, last, close, closed, adjacent, limit: Math.max(h.body, limit) }
}
export function eraseEmptyFence(
  src: string,
  block: { type: string; from: number; to: number } | undefined,
  from: number,
  to: number,
): Edit | undefined {
  if (block?.type !== 'fence' || from !== to || from >= block.to) return
  const body = fenceBody(src, block.from, block.to)
  if (!body?.closed || from < body.h.body || from > body.limit) return
  if (/[^ \t\n]/.test(src.slice(body.h.body, body.limit))) return
  // Keep both surrounding line breaks so the vacated paragraph remains editable.
  return { from: block.from, to: body.tail, text: '', undoCaret: from }
}

// Never strip the fences of a multi-block selection or turn following prose
// into part of a diagram. A complete, single diagram can retain its own markup.
function wrappedDiagram(text: string) {
  const body = fenceBody(text, 0, text.length)
  if (!body?.closed || body.h.lang.toLowerCase() !== 'mermaid') return
  const value = text.slice(body.h.body, body.limit)
  if (/^ {0,3}(?:~{3,}|\x60{3,})/m.test(value)) return
  return { ...body, value }
}
export function pasteDiagramLine(plain: string, at: number): Edit | undefined {
  const wrapped = wrappedDiagram(plain)
  if (wrapped) return { from: at, to: at, text: plain, caret: at + wrapped.h.body, previewDiagram: true }
  if (!diagramSource(plain) || /^ {0,3}(?:~{3,}|\x60{3,})/m.test(plain)) return
  const head = '~~~mermaid\n'
  return {
    from: at,
    to: at,
    text: head + plain + (plain.endsWith('\n') ? '' : '\n') + '~~~',
    caret: at + head.length,
    previewDiagram: true,
  }
}
export function pasteInFence(
  src: string,
  start: number,
  end: number,
  a: number,
  b: number,
  plain: string,
): Edit | undefined {
  const body = fenceBody(src, start, end)
  if (!body || a < body.h.body || b > body.limit) return
  const { h, tail, close, closed, adjacent, limit } = body
  const before = src.slice(h.body, a),
    after = src.slice(b, limit)
  const blank = !before.trim() && !after.trim()
  const wrapped = blank && (!h.lang || h.lang.toLowerCase() === 'mermaid') && wrappedDiagram(plain)
  const unwrap = wrapped && !plain.slice(wrapped.h.to, wrapped.h.body).trim()
  if (unwrap) plain = wrapped.value
  const value = before + plain + after
  const id = !h.lang && blank ? (unwrap ? 'mermaid' : detectLanguage(plain)) : h.lang
  const previewDiagram = blank && id.toLowerCase() === 'mermaid' && !!plain.trim()
  // A pasted line of backticks must never terminate the surrounding block.
  let marker = h.marker
  for (const m of value.matchAll(/^ {0,3}(\x60{3,}|~{3,})[ \t]*$/gm)) {
    if (m[1].startsWith(marker)) marker = m[1] + marker[0]
  }
  if (marker !== h.marker) {
    const head =
      h.indent +
      marker +
      src.slice(start + h.indent.length + h.marker.length, h.from) +
      id +
      src.slice(h.to, h.body)
    const suffix = closed ? '\n' + close.replace(close.trim(), marker) : ''
    return {
      from: start,
      to: tail,
      text: head + value + suffix,
      caret: start + head.length + before.length + plain.length,
      previewDiagram,
    }
  }
  if (adjacent) {
    const text = id + src.slice(h.to, a) + plain
    return { from: h.from, to: b, text: text + '\n', caret: h.from + text.length, previewDiagram }
  }
  if (id !== h.lang) return { from: h.from, to: b, text: id + src.slice(h.to, a) + plain, previewDiagram }
  return { from: a, to: b, text: plain, previewDiagram }
}
