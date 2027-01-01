import type Token from 'markdown-it/lib/token.mjs'

// The display always soft-wraps. Formatting is an explicit source edit and only
// offered for standalone fences that we can parse and write back unambiguously.
const languages = new Map<string, string>([
  ...['js', 'javascript', 'jsx', 'mjs', 'cjs'].map((name): [string, string] => [name, 'babel']),
  ...['ts', 'typescript', 'tsx', 'mts', 'cts'].map((name): [string, string] => [name, 'typescript']),
  ['json', 'json'],
  ['jsonc', 'jsonc'],
  ['json5', 'json5'],
  ['html', 'html'],
  ['css', 'css'],
  ['less', 'less'],
  ['scss', 'scss'],
  ['yaml', 'yaml'],
  ['yml', 'yaml'],
])
export function zoomHandle(formula = false) {
  const name = formula ? '公式' : '代码块'
  return (
    '<span class="zoomGrip ' +
    (formula ? 'formulaGrip' : 'codeGrip') +
    '" data-ui contenteditable="false" data-tip="拖动缩放' +
    name +
    '，双击还原" aria-label="' +
    name +
    '缩放" role="slider" aria-valuemin="60" aria-valuemax="200" aria-valuenow="100" tabindex="0"></span>'
  )
}
const select =
  '<button type="button" class="languageToggle" data-act="language" data-ui contenteditable="false" aria-haspopup="listbox" data-tip="选择代码语言" aria-label="选择代码语言">'

export function diagramFrame(t: Token, body: string) {
  if (t.level) return body
  return (
    '<div class="diagramBlock"><div class="codeBar diagramBar" contenteditable="false" data-ui>' +
    select +
    '<span>Mermaid</span></button>' +
    '<button type="button" data-act="diagramEdit">编辑图表源码</button>' +
    '<button type="button" data-act="diagramPreview">预览图表</button></div>' +
    body +
    '</div>'
  )
}
// A line break before a closing delimiter belongs to Markdown. At EOF
// without a delimiter, the last line break still belongs to the code.
export function codeBody(t: Token) {
  return t.meta?.openEnd ? t.content : t.content.replace(/\n$/, '')
}
export function codeFrame(t: Token, label: string, body: string, live = false) {
  const literal = t.type === 'code_block'
  const marker = live && !literal
  const picker = !literal && !t.level
  const header = !picker
    ? marker
      ? label
      : '<span>' + label + '</span>'
    : marker
      ? label + select + (t.info.trim() ? '' : '<span>选择语言</span>') + '</button>'
      : select + '<span>' + label + '</span></button>'
  const parser =
    t.meta?.closed && !t.level && t.content.trim()
      ? languages.get(t.info.trim().split(/\s/, 1)[0].toLowerCase())
      : undefined
  const format = parser
    ? '<button data-act="formatCode" data-parser="' +
      parser +
      '" aria-label="代码格式化" data-tip="代码格式化 · 修改此段，可按 Ctrl+Z 撤销">代码格式化</button>'
    : ''
  return (
    '<div class="codebox' +
    (live ? (literal ? ' indentedCode' : ' liveCode') : '') +
    '" data-code-at="' +
    (t.meta?.relative ?? 0) +
    '">' +
    (marker ? '<div class="mdFence codeBar">' : '<div class="codeBar" data-ui contenteditable="false">') +
    header +
    '<span class="codeActions" data-ui contenteditable="false">' +
    format +
    '<button type="button" data-act="wrapCode" class="wrapIcon" data-tip="切换自动换行" aria-label="切换自动换行">换行</button>' +
    (codeBody(t)
      ? '<button data-act="code" class="copyIcon" data-tip="复制代码" aria-label="复制代码"></button>'
      : '') +
    '</span></div>' +
    body +
    zoomHandle() +
    '</div>'
  )
}

export function formatRange(src: string, start: number, end: number) {
  const raw = src.slice(start, end).replace(/\n$/, '')
  const opening = raw.match(/^( {0,3})(~~~+|```+)[^\n]*\n/)
  const close = raw.lastIndexOf('\n') + 1
  if (!opening || close <= opening[0].length) return
  const [header, indent, delimiter] = opening
  const marker = raw.slice(close)
  if (!/^ {0,3}[~`]+[ \t]*$/.test(marker)) return
  const last = marker.trim()
  if (!last.startsWith(delimiter) || last.replaceAll(delimiter[0], '')) return
  const body = raw.slice(header.length, close)
  const code = indent
    ? body
        .split('\n')
        .map((line) => line.slice(Math.min(indent.length, line.match(/^ */)![0].length)))
        .join('\n')
    : body
  return { from: start + header.length, to: start + close, code, indent, delimiter }
}
let sharedFormatWorker: Worker | undefined
let sharedFormatIdle = 0
let sharedFormatBusy = false

export function formatCode(parser: string, code: string) {
  return new Promise<string>((resolve, reject) => {
    const reuse = !sharedFormatBusy
    const worker = reuse && sharedFormatWorker
      ? sharedFormatWorker
      : new Worker('./formatWorker.js', { type: 'module' })
    if (reuse) {
      sharedFormatWorker = worker
      sharedFormatBusy = true
      clearTimeout(sharedFormatIdle)
    }
    let settled = false
    const release = (keep: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      worker.onmessage = null
      worker.onerror = null
      if (reuse) {
        sharedFormatBusy = false
        if (keep && sharedFormatWorker === worker) {
          sharedFormatIdle = window.setTimeout(() => {
            if (!sharedFormatBusy && sharedFormatWorker === worker) {
              worker.terminate()
              sharedFormatWorker = undefined
            }
          }, 60000)
        } else {
          if (sharedFormatWorker === worker) sharedFormatWorker = undefined
          worker.terminate()
        }
      } else {
        worker.terminate()
      }
    }
    const timer = window.setTimeout(() => {
      release(false)
      reject(new Error('格式化耗时过长，已保留原文'))
    }, 12000)
    worker.onerror = () => {
      release(false)
      reject(new Error('无法加载本地格式化工具，已保留原文'))
    }
    worker.onmessage = ({ data }) => {
      release(true)
      if (data.error) reject(new Error(data.error))
      else resolve(data.text)
    }
    worker.postMessage({ parser, code })
  })
}
