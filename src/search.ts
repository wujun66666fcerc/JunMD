export function escapePattern(word: string) {
  return word.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
}

// V8 rejects very long regexp literals. For long single-line selections,
// reuse matching prefixes (KMP) and let /iu decide character equivalence.
// This also bounds the work when nearly identical prefixes overlap.
function* longMatches(text: string, word: string) {
  const chars = Array.from(word)
  const prefix = new Uint32Array(chars.length)
  const patterns = new Map<string, RegExp>()
  function accepts(a: string, b: string) {
    if (a === b) return true
    if (!/\p{Cased}/u.test(a)) return false
    let pattern = patterns.get(a)
    if (!pattern) patterns.set(a, (pattern = new RegExp(escapePattern(a), 'iu')))
    return pattern.test(b)
  }
  function step(i: number, char: string) {
    while (!accepts(chars[i], char)) {
      if (!i) return 0
      i = prefix[i - 1]
    }
    return i + 1
  }
  for (let i = 1; i < chars.length; i++) prefix[i] = step(prefix[i - 1], chars[i])
  let n = 0,
    end = 0
  for (const char of text) {
    end += char.length
    n = step(n, char)
    if (n === chars.length) {
      yield end - word.length
      n = 0
    }
  }
}

// Case conversion can expand a character (e.g. İ). Always return offsets
// into the original text, shared by highlighting, navigation and replacement.
export function* matchOffsets(text: string, word: string, exact = false) {
  if (!word || word.length > text.length) return
  if (exact || !/\p{Cased}/u.test(word)) {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) yield at
    return
  }
  if (word.length > 4096) return yield* longMatches(text, word)
  const pattern = new RegExp(escapePattern(word), 'igu')
  let match
  while ((match = pattern.exec(text)) !== null) yield match.index
}

export function firstMatch(text: string, word: string) {
  return matchOffsets(text, word).next().value ?? -1
}
