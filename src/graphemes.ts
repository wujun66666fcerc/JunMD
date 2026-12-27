let graphemes: Intl.Segmenter | undefined
export function clusters(text: string) {
  return (graphemes ??= new Intl.Segmenter('zh', { granularity: 'grapheme' })).segment(text)
}

// Round only the outer cuts of a preview. Match and edit offsets refer to
// the original source. Segment a local sample even for a multi-MB document.
export function excerptEdge(text: string, at: number, end = false) {
  if (at <= 0) return 0
  if (at >= text.length) return text.length
  if (/^[\x20-\x7e\u4e00-\u9fff]{2}$/.test(text.slice(at - 1, at + 1))) return at
  const start = Math.max(0, at - 48)
  const part = clusters(text.slice(start, at + 48)).containing(at - start - Number(end))!
  return start + part.index + (end ? part.segment.length : 0)
}
