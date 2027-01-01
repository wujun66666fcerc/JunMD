import { firstMatch } from './search'

export function Snippet({
  text,
  word,
  highlight,
  context,
}: {
  text: string
  word: string
  highlight?: number
  context?: boolean
}) {
  const token = word.includes(' ') ? (word.trim().split(/\s+/)[0] ?? word) : word
  const i = highlight ?? firstMatch(text, token)
  if (!token || i < 0) return <>{text}</>
  const match = <mark className="match">{text.slice(i, i + token.length)}</mark>
  const before = text.slice(0, i),
    after = text.slice(i + token.length)
  if (!context)
    return (
      <>
        {before}
        {match}
        {after}
      </>
    )
  return (
    <span className="searchExcerpt">
      <span dir="rtl">
        <bdi>{before.replace(/[\r\n\t]/g, ' ')}</bdi>
      </span>
      {match}
      <span>{after.replace(/[\r\n\t]/g, ' ')}</span>
    </span>
  )
}
