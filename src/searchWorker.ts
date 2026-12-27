// Only offsets and lengths cross back into the UI. Never return a partial replacement set.
export {}
self.onmessage = ({ data: { parts, query, exact } }) => {
  try {
    const pattern = new RegExp(query, exact ? 'gmu' : 'gimu')
    const hits: number[] = [],
      lengths: number[] = []
    for (const { text, offset } of parts)
      for (const match of (text as string).matchAll(pattern)) {
        if (!match[0].length) return self.postMessage({ error: '请使用不会匹配空文本的正则表达式' })
        if (hits.length === 50000) return self.postMessage({ error: '匹配超过 5 万处，请缩小查找范围' })
        hits.push(offset + match.index!)
        lengths.push(match[0].length)
      }
    self.postMessage({ hits, lengths })
  } catch {
    self.postMessage({ error: '正则表达式有误，请检查查找内容' })
  }
}
