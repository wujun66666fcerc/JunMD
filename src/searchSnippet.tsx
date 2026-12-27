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
  const i = highlight ?? firstMatch(text, word)
  if (!word || i < 0) return <>{text}</>
  const match = <mark className="match">{text.slice(i, i + word.length)}</mark>
  const before = text.slice(0, i),
    after = text.slice(i + word.length)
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
