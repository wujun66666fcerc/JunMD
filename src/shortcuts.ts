export const bindings = {
  settings: ['设置中心', 'Ctrl+,', '常用'],
  commandPalette: ['命令面板 / 快速打开', 'Ctrl+Shift+P', '常用'],
  new: ['新建文档', 'Ctrl+N', '常用'],
  open: ['打开文件', 'Ctrl+O', '常用'],
  save: ['保存', 'Ctrl+S', '常用'],
  saveAs: ['另存为', 'Ctrl+Shift+S', '常用'],
  export: ['导出文档', 'Ctrl+P', '常用'],
  close: ['关闭文档或分区', 'Ctrl+W', '常用'],
  edit: ['切换阅读与编辑', 'Ctrl+E', '常用'],
  source: ['切换源码', 'Ctrl+/', '常用'],
  find: ['查找', 'Ctrl+F', '常用'],
  replace: ['查找与替换', 'Ctrl+H', '常用'],
  search: ['全库搜索', 'Ctrl+Shift+F', '常用'],
  indent: ['增加一级缩进', 'Ctrl+]', '列表'],
  outdent: ['减少一级缩进', 'Ctrl+[', '列表'],
  ordered: ['有序列表', 'Ctrl+Shift+[', '列表'],
  bullet: ['无序列表', 'Ctrl+Shift+]', '列表'],
  task: ['待办清单', 'Ctrl+Shift+D', '列表'],
  bold: ['加粗', 'Ctrl+B', '格式'],
  italic: ['斜体', 'Ctrl+I', '格式'],
  strike: ['删除线', 'Alt+Shift+5', '格式'],
  inline: ['行内代码', 'Ctrl+Shift+`', '格式'],
  line: ['选择当前行', 'Ctrl+L', '格式'],
  quote: ['引用', 'Ctrl+Shift+Q', '格式'],
  h0: ['正文', 'Ctrl+0', '格式'],
  h1: ['一级标题', 'Ctrl+1', '格式'],
  h2: ['二级标题', 'Ctrl+2', '格式'],
  h3: ['三级标题', 'Ctrl+3', '格式'],
  h4: ['四级标题', 'Ctrl+4', '格式'],
  h5: ['五级标题', 'Ctrl+5', '格式'],
  h6: ['六级标题', 'Ctrl+6', '格式'],
  palette: ['插入菜单（原位编辑）', 'Ctrl+Shift+/', '插入'],
  link: ['插入链接', 'Ctrl+K', '插入'],
  table: ['插入表格', 'Ctrl+T', '插入'],
  fence: ['代码块', 'Ctrl+Shift+K', '插入'],
  math: ['公式块', 'Ctrl+Shift+M', '插入'],
  library: ['文档库', 'Ctrl+Shift+L', '视图'],
  outline: ['章节大纲', 'Ctrl+Shift+1', '视图'],
  notes: ['批注面板', 'Ctrl+Shift+N', '视图'],
  splitRight: ['向右分屏', 'Ctrl+\\', '视图'],
  maximizePane: ['最大化当前分区', 'Ctrl+Shift+\\', '视图'],
  nextPane: ['切换分区', 'Alt+`', '视图'],
  back: ['后退', 'Alt+Left', '视图'],
  forward: ['前进', 'Alt+Right', '视图'],
  focus: ['专注阅读', 'F11', '视图'],
} as const
export type Action = keyof typeof bindings
export type Overrides = Partial<Record<Action, string>>
export const actions = Object.keys(bindings) as Action[]
export const aliases: Partial<Record<Action, string>> = { inline: 'Ctrl+Shift+E', table: 'Ctrl+Shift+T' }
export function binding(id: Action, prefs?: Overrides) {
  return prefs?.[id] ?? bindings[id][1]
}
export function hint(id: Action, prefs?: Overrides) {
  return binding(id, prefs).replaceAll('+', ' ')
}
export function indexBindings(prefs?: Overrides) {
  const result = new Map<string, Action>()
  for (const id of actions) {
    const value = binding(id, prefs)
    if (value) result.set(value, id)
    if (aliases[id] && prefs?.[id] === undefined) result.set(aliases[id]!, id)
  }
  return result
}
const symbols: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  BracketRight: ']',
  BracketLeft: '[',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
  Backslash: '\\',
  '【': '[',
  '】': ']',
  '，': ',',
  '。': '.',
  '、': '/',
}
type Stroke = Pick<
  KeyboardEvent,
  'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'
>
export function chord(e: Stroke) {
  if (e.isComposing || e.metaKey || (!e.altKey && !e.ctrlKey && !/^F\d+$/.test(e.key))) return ''
  const key =
    symbols[e.code] ??
    symbols[e.key] ??
    (/^(Key[A-Z]|Digit\d|Arrow\w+)$/.test(e.code)
      ? e.code.replace(/^(Key|Digit|Arrow)/, '')
      : e.key.toUpperCase())
  if (
    !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Left|Right|Up|Down)$/.test(key) &&
    !Object.values(symbols).includes(key)
  )
    return ''
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + key
}
export function reserved(key: string) {
  return /^(?:Ctrl\+(?:Shift\+)?[ACVXYZ]|F2|Alt\+F4|Ctrl\+F4|Ctrl\+Alt\+.*|(?:.*\+)?F(?:5|12)|Ctrl\+Shift\+(?:I|J))$/.test(
    key,
  )
}
let current: Overrides | undefined
let lookup = indexBindings()
export function resolveKey(e: Stroke, prefs?: Overrides) {
  const key = chord(e)
  if (!key) return
  if (current !== prefs) {
    current = prefs
    lookup = indexBindings(prefs)
  }
  return lookup.get(key)
}
