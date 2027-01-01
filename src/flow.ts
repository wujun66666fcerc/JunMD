import { codeBody, codeFrame, diagramFrame } from './codeBlock'
import { inlineColumn, textExtent, linkSuffix } from './sourceMap'
import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'

// Editable text is a projection of the original source. The DOM is never serialized back
// into Markdown. Positions are relative to a section so typing above it doesn't replace it.
function escape(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
export function run(at: number, text: string, cls = '', html?: string, anchored = false) {
  return (
    '<span data-run="' +
    at +
    '"' +
    (cls ? ' class="' + cls + '" data-ui' : '') +
    (anchored ? ' data-code-length="' + text.length + '"' : '') +
    '>' +
    (html ?? escape(text)) +
    '</span>'
  )
}
export const stop = (at: number, side?: 'before' | 'after') =>
  run(at, '', side ? 'stop blockEdge ' + side : 'stop', '&#8203;')
// Keep a single run for syntax tokens spanning several lines. Chromium
// supplies no caret rect on a blank line in pre, and collapses the final
// one entirely. Only empty rows need a non-source caret target.
function codeRun(at: number, code: string, syntax: string, cls = '') {
  if (!/^\n|\n\n|\n$/.test(code)) return run(at, code, cls, syntax)
  const anchor = '<span data-ui class="codeStop">&#8203;</span>'
  let next = 0
  const html = syntax.replace(/\n/g, () => {
    next = code.indexOf('\n', next) + 1
    return next === code.length || code[next] === '\n' ? '\n' + anchor : '\n'
  })
  return run(at, code, cls, (code.startsWith('\n') ? anchor : '') + html, true)
}
// A quoted or list fence has non-code characters between its visible rows.
// Map each payload to its original start. Tabs expanded by the parser may
// have no exact source slice, in which case retain the literal projection.
function nestedRows(at: number, source: string, body: string) {
  const rows = source.split('\n')
  const lines = body.split('\n')
  if (lines.length !== rows.length) return
  for (const [i, row] of rows.entries()) {
    const text = lines[i]
    if (!row.endsWith(text)) return
    const start = at + row.length - text.length
    rows[i] = text ? run(start, text) : stop(start)
    at += row.length + 1
  }
  return rows.join('\n')
}
function outdentStyle(depth: number) {
  return ' style="margin-inline-start:calc(-' + depth + ' * var(--list-indent))"'
}
// The unfinished marker occupies a line of its own. It needs its own
// formatting context too: WebView clamps the native caret of inline text
// to the old list item's content edge even when Range reports the correct x.
export function draftMarker(depth: number) {
  return '<span class="draftMarker"' + outdentStyle(depth) + '>'
}
// Both projections use the same source-relative blank rows. Reading rows
// have no text nodes, so they never leak invisible characters into selections.
export function line(at: number, text: string, live: boolean, gap = false, exit = 0) {
  const blank = /^[ \t]*$/.test(text)
  if (!live && !blank) return ''
  const cls = 'mdLine' + (gap && blank ? ' gap' : '')
  const anchor = blank ? ' data-blank="' + at + '"' : ''
  const content = live ? (text ? run(at, text) : stop(at)) : ''
  return (
    '<div class="' + cls + '"' + (exit && !text ? outdentStyle(exit) : '') + anchor + '>' + content + '</div>'
  )
}
function special(at: number, text: string, html: string) {
  return (
    '<span class="expression">' +
    codeRun(at, text, escape(text), 'notation') +
    '<span class="result" contenteditable="false">' +
    html +
    '</span></span>'
  )
}
export function flow(
  md: MarkdownIt,
  tokens: Token[],
  src: string,
  starts: number[],
  base: number,
  end: number,
  env: object,
  highlight: (language: string, code: string) => string,
) {
  const render = (token: Token) => md.renderer.render([token], md.options, env)
  const plain = (a: number, b: number, cls = '') => {
    const raw = src.slice(a, b).replace(/\n$/, '')
    return '<div class="mdLiteral' + cls + '">' + codeRun(a - base, raw, escape(raw)) + '</div>'
  }
  const content = (t: Token, prev?: Token) => {
    const cell = t.meta?.cell
    if (!cell && !t.map) return render(t)
    const parts = t.content.split('\n')
    const children = t.children || []
    let idx = 0
    return parts
      .map((part, j) => {
        const start = cell?.start ?? starts[t.map![0] + j]
        const finish = cell?.end ?? (starts[t.map![0] + j + 1] ?? src.length + 1) - 1
        const raw = src.slice(start, finish)
        const off = cell ? 0 : inlineColumn(raw, part, j > 0)
        const a = start - base
        let until = idx
        while (
          until < children.length &&
          children[until].type !== 'softbreak' &&
          children[until].type !== 'hardbreak'
        )
          until++
        const tokens = children.slice(idx, until)
        idx = until + 1
        if (off < 0) return run(a, raw)
        // If inline code spans raw newlines, markdown-it folds them without emitting
        // softbreak tokens, which would misalign subsequent tokens with line splits.
        if (parts.length > 1 && tokens.some((ch) => ch.type === 'code_inline' && /[\r\n]/.test(ch.content))) {
          return run(a, raw)
        }
        const head = prev?.type === 'heading_open' && j === 0
        const prefix = raw.slice(0, off)
        let html = '',
          pos = off
        if (prefix && head) html += run(a, prefix, 'headingPrefix')
        if (!prefix && !cell && j === 0 && prev?.type === 'heading_open' && !part) return run(a, raw)
        // List and paragraph indentation is already supplied by the block layout.
        // Retain the original offsets without spending the indentation twice.
        if (prefix && !head && !prefix.trim()) html += run(a, prefix, 'pad')
        const take = (n: number, cls = '') => {
          if (n > 0) html += run(a + pos, raw.slice(pos, pos + n), cls)
          pos += n
        }
        // Keep escapes in the source runs, but only reveal them when the
        // enclosing link or inline code is being edited.
        const takeLabel = (n: number, escape?: RegExp) => {
          if (!escape) return take(n)
          const start = pos
          for (const match of raw.slice(start, start + n).matchAll(escape)) {
            take(start + match.index - pos)
            take(1, cell && match[0] === '\\|' ? 'cellEscape' : 'notation')
          }
          take(start + n - pos)
        }
        const literal = (n: number, tag: string, left: number, right: number) => {
          html += '<' + tag + '>'
          take(left, 'notation')
          takeLabel(n - left - right, cell ? /\\\|/g : undefined)
          take(right, 'notation')
          html += '</' + tag.split(' ')[0] + '>'
        }
        let link = false
        let aligned = true
        for (const child of tokens) {
          const kind = child.type
          if (kind === 'text') {
            let value = child.content
            if (!value) continue
            if (child.meta?.task !== undefined) {
              html +=
                '<input contenteditable="false" type="checkbox" tabindex="-1" data-start="' +
                child.meta.task +
                '" ' +
                (value[1] === ' ' ? '' : 'checked') +
                '> '
              pos += 4
              value = value.slice(4)
            }
            if (child.meta?.listExit) html += draftMarker(child.meta.listExit)
            takeLabel(
              textExtent(raw, pos, value, md.utils.unescapeAll),
              link ? /\\[\\\[\]|]/g : cell ? /\\\|/g : undefined,
            )
            if (child.meta?.listExit) html += '</span>'
          } else if (['em_open', 'strong_open', 's_open'].includes(kind)) {
            html += '<' + child.tag + '>'
            take(child.markup.length || 2, 'notation')
          } else if (['em_close', 'strong_close', 's_close'].includes(kind)) {
            take(child.markup.length || 2, 'notation')
            html += '</' + child.tag + '>'
          } else if (kind === 'code_inline') {
            const len = child.markup.length
            // CommonMark closes a backtick span at a run of EXACTLY `len` backticks.
            let close = -1
            for (let k = pos + len; k <= raw.length - len; k++) {
              if (raw[k] !== '`') continue
              let runEnd = k
              while (runEnd < raw.length && raw[runEnd] === '`') runEnd++
              if (runEnd - k === len) {
                close = k
                break
              }
              k = runEnd - 1
            }
            if (close >= 0) literal(close + len - pos, 'code', len, len)
            else {
              aligned = false
              break
            }
          } else if (kind === 'footnote_ref') {
            const label = child.meta?.label
            const ref = label ? '[^' + label + ']' : undefined
            if (ref && raw.startsWith(ref, pos)) {
              take(ref.length)
            } else if (raw.startsWith('[^', pos)) {
              const close = raw.indexOf(']', pos + 2)
              if (close >= 0) take(close + 1 - pos)
              else {
                aligned = false
                break
              }
            } else if (raw.startsWith('^[', pos)) {
              let depth = 1,
                k = pos + 2
              while (k < raw.length && depth > 0) {
                if (raw[k] === '\\') k++
                else if (raw[k] === '[') depth++
                else if (raw[k] === ']') depth--
                k++
              }
              if (depth === 0) take(k - pos)
              else {
                aligned = false
                break
              }
            } else {
              aligned = false
              break
            }
          } else if (kind === 'photo' || kind === 'image' || kind === 'direct' || kind === 'mathInline') {
            const token = cell ? child.meta.token.replaceAll('|', '\\|') : child.meta.token
            const at = raw.indexOf(token, pos)
            if (at < 0) continue
            take(at - pos)
            if (kind === 'direct') {
              const left = child.meta.wiki ? (token.indexOf('|') >= 0 ? token.indexOf('|') + 1 : 2) : 1
              const right = child.meta.wiki ? 2 : token.length - token.indexOf('](')
              literal(
                token.length,
                'a title="按住 Ctrl 单击打开链接" data-href="' +
                  md.utils.escapeHtml(child.meta.src) +
                  '"' +
                  (child.meta.wiki ? ' data-wiki="1"' : ''),
                left,
                right,
              )
            } else {
              const result = md.renderer.renderInline([child], md.options, env)
              html +=
                stop(a + pos) +
                (kind === 'mathInline' ? special(a + pos, token, result) : result) +
                stop(a + pos + token.length)
              pos += token.length
            }
          } else if (kind === 'link_open') {
            link = true
            html +=
              '<a title="按住 Ctrl 单击打开链接" data-href="' +
              md.utils.escapeHtml(child.attrGet('href') || '') +
              '">'
            if (raw[pos] === '<' || raw[pos] === '[') take(1, 'notation')
          } else if (kind === 'link_close') {
            link = false
            take(linkSuffix(child, raw, pos), 'notation')
            html += '</a>'
          }
        }
        if (!aligned) return run(a, raw)
        if (pos < raw.length) take(raw.length - pos)
        if (!raw.slice(off) || /\[.\] $/.test(raw)) html += stop(a + raw.length)
        if (cell && cell.limit > finish) html += run(finish - base, src.slice(finish, cell.limit), 'pad')
        return html
      })
      .join('<br>')
  }
  const pieces: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const a = t.map ? starts[t.map[0]] : base
    const b = t.map ? (starts[t.map[1]] ?? src.length) : end
    if (t.type === 'inline') pieces.push(content(t, tokens[i - 1]))
    else if (t.type === 'fence' || t.type === 'math' || t.type === 'hr') {
      const raw = t.meta?.openEnd ? src.slice(a, b) : src.slice(a, b).replace(/\n$/, '')
      if (t.type !== 'fence' || /^mermaid(?:\s|$)/i.test(t.info.trim())) {
        const content = special(a - base, raw, render(t))
        pieces.push(
          '<div class="mdBlock">' + (t.type === 'fence' ? diagramFrame(t, content) : content) + '</div>',
        )
      } else {
        const first = raw.split('\n', 1)[0]
        const close = raw.slice(raw.lastIndexOf('\n') + 1)
        const closed = t.meta?.closed
        const code = raw.slice(first.length + 1, closed ? raw.length - close.length - 1 : undefined)
        const bodyAt = a - base + first.length + 1
        const adjacent = closed && raw.length === first.length + close.length + 1
        const projected =
          !t.level || (!adjacent && !code)
            ? undefined
            : adjacent
              ? stop(bodyAt + close.match(/^[ \t>]*/)![0].length)
              : nestedRows(bodyAt, code, codeBody(t))
        const cls = [adjacent && 'emptyFence', projected && 'nestedCode'].filter(Boolean).join(' ')
        const lang = t.info.trim().split(/\s/, 1)[0].toLowerCase()
        // The surrounding quote and list are already visible. Keep the
        // editable fence and language anchored to their actual source.
        const marker = (at: number, text: string) => {
          const prefix = t.level ? Math.max(0, text.indexOf(t.markup)) : 0
          return run(at + prefix, text.slice(prefix))
        }
        pieces.push(
          codeFrame(
            t,
            marker(a - base, first),
            (cls ? '<pre class="' + cls + '"><code>' : '<pre><code>') +
              (projected ??
                (code
                  ? codeRun(bodyAt, code, code === codeBody(t) ? highlight(lang, code) : escape(code))
                  : adjacent ||
                      (raw.includes('\n') && (!closed || raw.length > first.length + close.length + 1))
                    ? stop(bodyAt)
                    : '')) +
              '</code></pre>' +
              (closed
                ? '<div class="mdFence">' + marker(a - base + raw.length - close.length, close) + '</div>'
                : ''),
            true,
          ),
        )
      }
    } else if (t.type === 'code_block') pieces.push(codeFrame(t, 'text', plain(a, t.level ? b : end), true))
    else if (t.type === 'list_item_open' && t.meta?.emptyAt !== undefined) {
      // Empty items can own blank lines. Their editable marker ends at the first EOL.
      pieces.push(render(t), stop(t.meta.emptyAt))
    } else if (t.type === 'footnote_block_open') {
      pieces.push(
        '<div contenteditable="false">' + md.renderer.render(tokens.slice(i), md.options, env) + '</div>',
      )
      break
    } else if (t.type === 'table_open' && t.level > 0) {
      // Only the nested table needs literal pipe editing. Its siblings
      // still own their normal controls and the surrounding quotation.
      pieces.push(plain(a, b, ' nestedTable'))
      while (i + 1 < tokens.length && tokens[i].type !== 'table_close') i++
    } else if (md.renderer.rules[t.type])
      pieces.push(md.renderer.rules[t.type]!(tokens, i, md.options, env, md.renderer))
    else pieces.push(md.renderer.renderToken(tokens, i, md.options))
  }
  return pieces.join('')
}
