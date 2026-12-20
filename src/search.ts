// Case conversion can expand a character (e.g. İ). Always return offsets
// into the original text, shared by highlighting, navigation and replacement.
export function* matchOffsets(text: string, word: string, exact = false) {
  if (!word) return
  const literal = word.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(literal, exact ? 'gu' : 'giu')
  let match
  while ((match = pattern.exec(text)) !== null) yield match.index
}

export function firstMatch(text: string, word: string) {
  return matchOffsets(text, word).next().value ?? -1
}
