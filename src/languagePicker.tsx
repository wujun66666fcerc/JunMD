import { useId, useLayoutEffect, useRef, useState } from 'react'
import { suggestions } from './codeLanguage'
import { FileCode2 } from 'lucide-react'

declare const __LANGUAGE_ICONS__: Record<string, string>
const icons = __LANGUAGE_ICONS__

export function LanguagePicker({
  anchor,
  initial,
  close,
  choose,
}: {
  anchor: HTMLElement
  initial: string
  close: (restore?: boolean) => void
  choose: (id: string) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const [input, setInput] = useState('')
  const [index, setIndex] = useState(0)
  const items = suggestions(input)
  const current = items[index]
  useLayoutEffect(() => {
    const el = popup.current!
    const view = anchor.closest('.scroll')!
    function place() {
      if (!anchor.isConnected) return close()
      const rect = anchor.getBoundingClientRect()
      const bounds = view.getBoundingClientRect()
      if (rect.bottom < bounds.top || rect.top > bounds.bottom) return close()
      const above = rect.top - 12,
        below = innerHeight - rect.bottom - 12
      const up = below < 280 && above > below
      el.style.maxHeight = Math.max(90, up ? above : below) + 'px'
      el.style.left = Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + 'px'
      el.style.top = up ? 'auto' : rect.bottom + 5 + 'px'
      el.style.bottom = up ? innerHeight - rect.top + 5 + 'px' : 'auto'
    }
    const outside = (e: Event) => {
      const node = e.target as Node
      if (!el.contains(node) && !anchor.contains(node)) close()
    }
    const dismiss = () => close()
    anchor.setAttribute('aria-expanded', 'true')
    const observer = new ResizeObserver(place)
    observer.observe(view)
    observer.observe(anchor)
    place()
    el.querySelector('input')!.focus({ preventScroll: true })
    view.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    window.addEventListener('blur', dismiss)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      observer.disconnect()
      anchor.removeAttribute('aria-expanded')
      view.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      window.removeEventListener('blur', dismiss)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [anchor])
  useLayoutEffect(() => {
    const list = popup.current!.lastElementChild!
    const row = list.children[index] as HTMLElement | undefined
    if (!row) return
    if (!index || row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }, [index, input])
  return (
    <div ref={popup} className="pop languagePicker" data-ui>
      <input
        aria-label="代码语言"
        placeholder="输入代码语言"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-controls={id}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={current ? id + index : undefined}
        value={input}
        onChange={(e) => {
          setInput(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (['ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Tab'].includes(e.key)) {
            e.stopPropagation()
            e.preventDefault()
            if (e.key === 'Escape' || (e.key === 'Tab' && !input)) return close(true)
            if (e.key === 'Enter' || e.key === 'Tab') return current && choose(current.id)
            if (items.length) setIndex((index + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length)
          }
        }}
      />
      <div role="listbox" id={id} aria-label="选择代码语言" onMouseDown={(e) => e.preventDefault()}>
        {items.map(({ id: lang, title }, i) => (
          <button
            type="button"
            role="option"
            tabIndex={-1}
            id={id + i}
            key={lang}
            aria-selected={index === i}
            data-current={lang === initial || undefined}
            onClick={() => choose(lang)}
          >
            {Object.hasOwn(icons, lang) ? (
              <img className="languageIcon" src={icons[lang]} alt="" draggable={false} />
            ) : (
              <FileCode2 className="languageIcon" aria-hidden="true" />
            )}
            <span>{title}</span>
            {lang !== title.toLowerCase() && <small>{lang}</small>}
          </button>
        ))}
        {!current && <span className="languageHelp">请输入单个语言名称</span>}
      </div>
    </div>
  )
}
