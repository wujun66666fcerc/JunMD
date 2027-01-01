import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Replace, X } from 'lucide-react'
import { Btn, usePopupPosition } from './common'
import type { Block } from './markdown'
import { showSourceMatch } from './scroll'
import { useMatches } from './useMatches'
import { combine, textBudget } from './textEdits'
import { escapePattern } from './search'
import { excerptEdge } from './graphemes'
import { clearSearchGap, markTabs, projectMatches, revealMatch } from './searchHighlights'

function preview(text: string, from: number, to: number) {
  if (to - from > 100) {
    const left = excerptEdge(text, from + 60, true)
    const right = excerptEdge(text, to - 36)
    if (left < right) return text.slice(from, left) + '…' + text.slice(right, to)
  }
  return text.slice(from, to)
}

function FindPanel({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  usePopupPosition(panel, (el) => {
    const area = el.parentElement!.getBoundingClientRect()
    const header = el.parentElement!.querySelector('.paneTitle')
    return {
      x: area.right - 12 - el.offsetWidth,
      y: (header?.getBoundingClientRect().bottom ?? area.top) + 8,
    }
  })
  return (
    <div
      className="find pop"
      role="search"
      ref={panel}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {children}
    </div>
  )
}

type Props = {
  searching: boolean
  flash?: { word: string; offset: number }
  text: string
  layout: { blocks: Block[]; raw: boolean; live: boolean }
  paper: React.RefObject<HTMLDivElement | null>
  scroll: React.RefObject<HTMLDivElement | null>
  input: React.RefObject<HTMLTextAreaElement | null>
  jump: (offset: number) => void
  pairedScroll: (a: HTMLElement, b: HTMLElement) => void
  closeFind: () => void
  apply: (op: NonNullable<ReturnType<typeof combine>>, from: number, to: number, backward: boolean) => void
}

export function useDocumentFind({
  searching,
  flash,
  text,
  layout,
  paper,
  scroll,
  input,
  jump,
  pairedScroll,
  closeFind,
  apply,
}: Props) {
  const { blocks, raw, live } = layout
  const [activation, activateAgain] = useState(0)
  const [replace, setReplace] = useState(false),
    [q, setQ] = useState(''),
    [sub, setSub] = useState(''),
    [hitOffset, setHitOffset] = useState(0)
  const queryInput = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<{ at: number; word: string; backward: boolean }>()
  const [exact, setExact] = useState(false),
    [regex, setRegex] = useState(false)
  const needle = searching ? q : (flash?.word ?? '')
  const {
    hits: matches,
    lengths,
    message,
  } = useMatches(
    searching && q ? text : '',
    searching ? q : '',
    searching && exact,
    searching && regex,
    selection,
  )
  // Global search has already resolved a specific source offset. Avoid
  // matching and painting the rest of a long document a second time.
  const hits = useMemo(() => (flash ? [flash.offset] : matches), [matches, flash])
  const hit = useMemo(() => {
    const i = hits.findIndex((offset) => offset >= hitOffset)
    return i < 0 ? 0 : i
  }, [hits, hitOffset])
  function activate(expand: boolean, seed: string, start: number, backward = false) {
    if (seed && !seed.includes('\n')) {
      setQ(regex ? escapePattern(seed) : seed)
      setSelection({ at: start, word: seed, backward })
      setHitOffset(start)
    } else if (!searching) setSelection(undefined)
    setReplace(expand)
    activateAgain((n) => n + 1)
  }
  const currentMatch = hits[hit]
  const matchEnd = currentMatch + (lengths?.[hit] ?? needle.length)
  const removed = useMemo(
    () => (lengths ? lengths.reduce((sum, n) => sum + n, 0) : hits.length * needle.length),
    [hits.length, lengths, needle.length],
  )
  const tooLarge = replace && hits.length * sub.length - removed > textBudget
  useLayoutEffect(() => {
    if (searching) queryInput.current?.select()
  }, [searching, activation])
  useLayoutEffect(() => {
    if (!searching || !scroll.current) return
    const view = scroll.current
    const other = !raw && input.current?.closest<HTMLElement>('.sourceScroll')
    return () => {
      clearSearchGap(view)
      if (other) {
        clearSearchGap(other)
        pairedScroll(view, other)
      }
    }
  }, [searching, raw, live])
  const sourceRange = useRef<Range | undefined>(undefined)
  useLayoutEffect(() => {
    if (!searching || !input.current || currentMatch === undefined) return
    const source = showSourceMatch(input.current, currentMatch, matchEnd)
    sourceRange.current = source?.range
    return () => {
      sourceRange.current = undefined
      source?.clear()
    }
  }, [searching, layout, currentMatch, matchEnd, text])
  const projection = useRef<ReturnType<typeof projectMatches> | undefined>(undefined)
  const visible = useRef<((hit: number) => StaticRange[]) | undefined>(undefined)
  const revealed = useRef<Props['flash']>(undefined)
  const showing = searching || !!needle
  useLayoutEffect(() => {
    projection.current =
      showing && !raw && paper.current ? projectMatches(paper.current, blocks, text, live) : undefined
  }, [showing, layout])
  useLayoutEffect(() => {
    if (!projection.current || !hits.length || !paper.current || !scroll.current) return
    const { highlight, current } = projection.current(hits, needle.length, lengths)
    visible.current = current
    const name = searching ? 'find-matches' : 'find-current'
    const clear = highlight(scroll.current, name)
    // The CSS highlight follows the active pane. Reapplying it must not
    // move a reader who already scrolled away from this search result.
    if (flash && revealed.current !== flash && scroll.current) {
      revealed.current = flash
      const range = current(0)[0]
      if (range) revealMatch(scroll.current, range)
    }
    return () => {
      visible.current = undefined
      clear()
    }
  }, [hits, searching, layout, needle.length, flash])
  const revealRef = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    if (!searching || currentMatch === undefined) {
      revealRef.current = () => {}
      return
    }
    const ranges = visible.current?.(hit) ?? []
    const current = new Highlight()
    current.priority = 1
    for (const range of ranges) current.add(range)
    CSS.highlights.set('find-current', current)
    const view = scroll.current
    const other = !raw && input.current?.closest<HTMLElement>('.sourceScroll')
    const panel = queryInput.current?.closest('.find')
    revealRef.current = () => {
      if (!view) return
      const overlay = panel?.getBoundingClientRect()
      const range = raw ? sourceRange.current : ranges[0]
      const shown = range && revealMatch(view, range, overlay)
      // If only the source contains the match (e.g. a link destination),
      // let it lead normal scroll sync, without an extra jump in the preview.
      if (other && sourceRange.current && revealMatch(other, sourceRange.current, overlay)) {
        if (shown) pairedScroll(view, other)
      } else if (!shown && !raw) jump(currentMatch)
    }
    revealRef.current()
    // Reveal may add padding above the first result to avoid the panel.
    // Measure tab boxes in both columns after applying that correction.
    const tabs = text.slice(currentMatch, matchEnd).includes('\t')
    const clearTab = tabs && view && !raw ? markTabs(view, ranges, panel) : undefined
    const sheet = raw ? view : other
    const clearSourceTab =
      tabs && sheet && sourceRange.current ? markTabs(sheet, [sourceRange.current], panel) : undefined
    return () => {
      clearTab?.()
      clearSourceTab?.()
      if (CSS.highlights.get('find-current') === current) CSS.highlights.delete('find-current')
    }
  }, [hit, hits, searching, layout])
  useLayoutEffect(() => {
    if (!searching) return
    const view = scroll.current
    const other = !raw && input.current?.closest<HTMLElement>('.sourceScroll')
    const panel = queryInput.current?.closest('.find')
    const observer = new ResizeObserver(() => revealRef.current())
    if (view) observer.observe(view)
    if (other) observer.observe(other)
    if (panel) observer.observe(panel)
    return () => observer.disconnect()
  }, [searching, layout, scroll, input])
  function advance(i: number) {
    if (!hits.length) return
    const index = (i + hits.length) % hits.length
    setHitOffset(hits[index])
  }
  function replaceMatches(all: boolean) {
    if (!hits.length || (all && tooLarge)) return
    function* patches() {
      const limit = all ? hits.length : hit + 1
      for (let i = all ? 0 : hit; i < limit; i++) {
        const from = hits[i]
        yield { from, to: from + (lengths?.[i] ?? q.length), text: sub }
      }
    }
    const op = combine(text, patches())
    setHitOffset(all ? 0 : currentMatch + sub.length)
    if (!op) return
    setSelection(undefined)
    apply(op, currentMatch, matchEnd, selection?.at === currentMatch && selection.backward)
  }
  const panel = searching && (
    <FindPanel onClose={closeFind}>
      <div className="findFields">
        <Btn
          label={replace ? '收起替换' : '展开替换'}
          aria-expanded={replace}
          onClick={() => setReplace(!replace)}
        >
          <Replace />
        </Btn>
        <input
          ref={queryInput}
          autoFocus
          aria-label="查找当前文档"
          value={q}
          placeholder="查找当前文档"
          onChange={(e) => {
            setQ(e.target.value)
            setSelection(undefined)
            setHitOffset(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) advance(hit + (e.shiftKey ? -1 : 1))
          }}
        />
        {replace && (
          <div className="replaceRow">
            <input
              aria-label="替换为"
              placeholder="替换为"
              value={sub}
              onChange={(e) => setSub(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat) {
                  e.preventDefault()
                  replaceMatches(false)
                }
              }}
            />
            <button disabled={!hits.length} onClick={() => replaceMatches(false)}>
              替换
            </button>
            <button disabled={!hits.length || tooLarge} onClick={() => replaceMatches(true)}>
              全部替换
            </button>
          </div>
        )}
        <div>
          <Btn
            label="区分大小写"
            on={exact}
            onClick={() => {
              setExact(!exact)
              setHitOffset(currentMatch ?? hitOffset)
              queryInput.current?.focus()
            }}
          >
            Aa
          </Btn>
          <Btn
            label="正则表达式"
            on={regex}
            onClick={() => {
              setRegex(!regex)
              setHitOffset(currentMatch ?? hitOffset)
              if (selection) setQ(regex ? selection.word : escapePattern(selection.word))
              queryInput.current?.focus()
            }}
          >
            .*
          </Btn>
          <small>
            {hits.length ? hit + 1 : 0}/{hits.length}
          </small>
          <Btn label="上一个" disabled={!hits.length} onClick={() => advance(hit - 1)}>
            <ChevronUp />
          </Btn>
          <Btn label="下一个" disabled={!hits.length} onClick={() => advance(hit + 1)}>
            <ChevronDown />
          </Btn>
          <Btn label="关闭查找" onClick={closeFind}>
            <X />
          </Btn>
        </div>
      </div>
      {message && <output role="status">{message}</output>}
      {tooLarge && <output role="status">全部替换会新增过多文字，请缩小查找范围或逐个替换</output>}
      {!raw && currentMatch !== undefined && (
        <output aria-label="当前匹配的源码">
          <span>源码</span>
          {text
            .slice(excerptEdge(text, currentMatch - 24), currentMatch)
            .split('\n')
            .at(-1)}
          <mark>{preview(text, currentMatch, matchEnd)}</mark>
          {text.slice(matchEnd, excerptEdge(text, matchEnd + 18, true)).split('\n')[0]}
        </output>
      )}
    </FindPanel>
  )
  return { panel, activate }
}
