import { format } from 'prettier/standalone'
import babel from 'prettier/plugins/babel'
import typescript from 'prettier/plugins/typescript'
import estree from 'prettier/plugins/estree'
import html from 'prettier/plugins/html'
import postcss from 'prettier/plugins/postcss'
import yaml from 'prettier/plugins/yaml'

// This module is a separate entry point. It never loads on the reading path.
self.onmessage = async ({ data: { parser, code } }) => {
  try {
    if (parser === 'json') JSON.parse(code)
    const text = await format(code, {
      parser,
      plugins: [babel, typescript, estree, html, postcss, yaml],
      endOfLine: 'lf',
      printWidth: 80,
      tabWidth: 2,
    })
    self.postMessage({ text })
  } catch (err) {
    const line = (err as { loc?: { start?: { line?: number } } })?.loc?.start?.line
    self.postMessage({ error: '请检查代码语法' + (line ? '（第 ' + line + ' 行）' : '') + '，已保留原文' })
  }
}
