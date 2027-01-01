import { useEffect, useMemo, useState } from 'react'
import { matchOffsets } from './search'

type Result = { hits: number[]; lengths?: number[]; message?: string }
const empty: Result = { hits: [] }

let sharedSearchWorker: Worker | undefined
let sharedSearchTimer = 0
function getSearchWorker() {
  clearTimeout(sharedSearchTimer)
  if (!sharedSearchWorker) sharedSearchWorker = new Worker('./searchWorker.js', { type: 'module' })
  return sharedSearchWorker
}
function releaseSearchWorker(kill: boolean) {
  clearTimeout(sharedSearchTimer)
  if (kill) {
    sharedSearchWorker?.terminate()
    sharedSearchWorker = undefined
  } else if (sharedSearchWorker) {
    sharedSearchTimer = window.setTimeout(() => {
      sharedSearchWorker?.terminate()
      sharedSearchWorker = undefined
    }, 60000)
  }
}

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
    let active = true,
      deadline = 0,
      worker: Worker | undefined
    const finish = (result: Result, kill = false) => {
      if (!active) return
      active = false
      clearTimeout(deadline)
      if (worker) {
        worker.onmessage = null
        worker.onerror = null
      }
      releaseSearchWorker(kill)
      setReply({ request, result })
    }
    const delay = window.setTimeout(() => {
      worker = getSearchWorker()
      worker.onmessage = ({ data }) => finish(data.error ? { hits: [], message: data.error } : data)
      worker.onerror = () => finish({ hits: [], message: '无法启动正则查找' }, true)
      deadline = window.setTimeout(() => finish({ hits: [], message: '正则查找超时，请简化表达式' }, true), 1000)
      worker.postMessage(request)
    }, 120)
    return () => {
      clearTimeout(delay)
      clearTimeout(deadline)
      if (active) {
        active = false
        if (worker) {
          worker.onmessage = null
          worker.onerror = null
          releaseSearchWorker(true)
        }
      }
    }
  }, [request])
  return useMemo<Result>(() => {
    if (!query) return empty
    if (!regex) {
      const hits: number[] = []
      const asciiOnly = /^[\x00-\x7f]+$/.test(query)
      const q = exact || !asciiOnly ? query : query.toLowerCase()
      for (const part of request.parts) {
        if (!exact && asciiOnly && part.text.length > 65536) {
          const hay = part.text.toLowerCase()
          if (hay.length === part.text.length) {
            let from = 0
            while (from <= hay.length - q.length) {
              const at = hay.indexOf(q, from)
              if (at < 0) break
              hits.push(part.offset + at)
              from = at + q.length
            }
            continue
          }
        }
        for (const i of matchOffsets(part.text, query, exact)) hits.push(part.offset + i)
      }
      return { hits }
    }
    return reply?.request === request ? reply.result : { hits: [], message: '正在查找…' }
  }, [request, reply])
}
