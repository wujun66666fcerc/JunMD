import { useEffect, useMemo, useState } from 'react'
import { matchOffsets } from './search'

type Result = { hits: number[]; lengths?: number[]; message?: string }
const empty: Result = { hits: [] }
export function useMatches(
  text: string,
  query: string,
  exact: boolean,
  regex: boolean,
  selection?: { at: number; word: string },
) {
  const request = useMemo(() => {
    // A literal selection can overlap an earlier match. Keep both scans
    // disjoint so the selected occurrence wins for every replace action.
    const at = selection && text.startsWith(selection.word, selection.at) ? selection.at : 0
    const parts = at
      ? [
          { text: text.slice(0, at), offset: 0 },
          { text: text.slice(at), offset: at },
        ]
      : [{ text, offset: 0 }]
    return { parts, query, exact, regex }
  }, [text, query, exact, regex, selection])
  const [reply, setReply] = useState<{ request: typeof request; result: Result }>()
  useEffect(() => {
    setReply(undefined)
    if (!regex || !query) return
    let worker: Worker | undefined, deadline: number
    const finish = (result: Result) => {
      clearTimeout(deadline)
      worker?.terminate()
      setReply({ request, result })
    }
    const delay = window.setTimeout(() => {
      worker = new Worker('./searchWorker.js', { type: 'module' })
      worker.onmessage = ({ data }) => finish(data.error ? { hits: [], message: data.error } : data)
      worker.onerror = () => finish({ hits: [], message: '无法启动正则查找' })
      deadline = window.setTimeout(() => finish({ hits: [], message: '正则查找超时，请简化表达式' }), 1000)
      worker.postMessage(request)
    }, 120)
    return () => {
      clearTimeout(delay)
      clearTimeout(deadline)
      worker?.terminate()
    }
  }, [request])
  return useMemo<Result>(() => {
    if (!query) return empty
    if (!regex) {
      const hits = []
      for (const part of request.parts)
        for (const i of matchOffsets(part.text, query, exact)) hits.push(part.offset + i)
      return { hits }
    }
    return reply?.request === request ? reply.result : { hits: [], message: '正在查找…' }
  }, [request, reply])
}
