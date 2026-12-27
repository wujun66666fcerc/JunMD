import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

// Keep the full scroll range, the current viewport with a buffer, and any
// off-screen rows still needed by keyboard focus or aria-activedescendant.
type Geometry = { top: (index: number) => number; at: (pixel: number) => number }
export function useVirtualRows(height: number, group: number, geometry?: Geometry) {
  const list = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ start: 0, end: group * 3 })
  const measure = useCallback(() => {
    const view = list.current
    if (!view) return
    const page = Math.floor(view.scrollTop / height / group) * group
    const start = Math.max(0, page - group)
    const end = page + 2 * group + Math.ceil(view.clientHeight / height)
    setRange((last) => (last.start === start && last.end === end ? last : { start, end }))
  }, [height, group])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(list.current!)
    measure()
    return () => observer.disconnect()
  }, [measure])

  function scrolled(e: React.UIEvent<HTMLDivElement>) {
    const { scrollTop, clientHeight } = e.currentTarget
    // A scrollbar jump can skip the buffer in a single frame.
    if (scrollTop < range.start * height || scrollTop + clientHeight > range.end * height) flushSync(measure)
    else measure()
  }
  const reveal = useCallback(
    (index: number) => {
      const view = list.current!
      const top = geometry ? geometry.top(index) : index * height
      if (top < view.scrollTop) view.scrollTop = top
      else if (top + height > view.scrollTop + view.clientHeight)
        view.scrollTop = top + height - view.clientHeight
      measure()
    },
    [height, measure, geometry],
  )
  const first = geometry ? geometry.at(range.start * height) : range.start
  const end = geometry ? geometry.at(range.end * height) + 1 : range.end
  function focusRow(index: number) {
    // Synchronous focus requires the actual button to be mounted.
    if (index < first || index >= end) flushSync(() => reveal(index))
    else reveal(index)
  }
  function indices(count: number, ...pins: number[]) {
    const rows: number[] = []
    for (let i = first; i < Math.min(end, count); i++) rows.push(i)
    for (const i of pins) if (i >= 0 && i < count && !rows.includes(i)) rows.push(i)
    return rows.sort((a, b) => a - b)
  }
  function destination(key: string, index: number, count: number) {
    if (!count) return
    switch (key) {
      case 'Home':
        return 0
      case 'End':
        return count - 1
      case 'ArrowUp':
        return Math.max(0, index - 1)
      case 'ArrowDown':
        return Math.min(count - 1, index + 1)
      case 'PageUp':
      case 'PageDown': {
        const step = Math.max(1, Math.floor(list.current!.clientHeight / height))
        return key === 'PageUp' ? Math.max(0, index - step) : Math.min(count - 1, index + step)
      }
    }
  }
  return { list, scrolled, reveal, focusRow, indices, destination }
}
