// One delayed overlay for the active control, including buttons rendered
// by Markdown. No per-block timers, pointermove handlers or React redraws.
export function installHints() {
  const tip = document.createElement('div')
  tip.className = 'controlHint'
  tip.popover = 'manual'
  tip.setAttribute('role', 'tooltip')
  document.body.append(tip)
  let current: HTMLElement | null = null,
    timer = 0,
    warmUntil = 0
  const label = (el: HTMLElement) => el.dataset.tip || el.ariaLabel || ''
  const observer = new MutationObserver(() => {
    if (
      current &&
      (!current.isConnected ||
        current.hidden ||
        !current.getClientRects().length ||
        label(current) !== tip.textContent ||
        current.matches('[aria-expanded=true][aria-haspopup]'))
    )
      hide()
  })
  function hide() {
    if (!current) return
    clearTimeout(timer)
    observer.disconnect()
    if (tip.matches(':popover-open')) {
      tip.hidePopover()
      warmUntil = performance.now() + 400
    }
    current = null
  }
  function arm(el: HTMLElement | null, keyboard = false) {
    if (el === current) return
    hide()
    if (!el || !label(el) || document.body.classList.contains('dragging')) return
    current = el
    timer = window.setTimeout(
      () => {
        if (
          !el.isConnected ||
          !el.getClientRects().length ||
          el.matches('[aria-expanded=true][aria-haspopup]') ||
          !(keyboard ? el.matches(':focus-visible') : el.matches(':hover'))
        )
          return hide()
        tip.textContent = label(el)
        const r = el.getBoundingClientRect()
        tip.showPopover()
        const { width, height } = tip.getBoundingClientRect()
        // Keep the replace row and the source preview legible while
        // the pointer rests on the next/previous buttons.
        const find = el.closest('.find')?.getBoundingClientRect()
        const bounds = find ?? r
        const above = (find && bounds.top >= height + 13) || bounds.bottom + height + 13 > innerHeight
        const top = above ? bounds.top - 7 - height : bounds.bottom + 7
        tip.style.top = Math.max(6, top) + 'px'
        tip.style.left = Math.max(6, Math.min(innerWidth - width - 6, r.left + (r.width - width) / 2)) + 'px'
        observer.observe(el, {
          attributes: true,
          attributeFilter: ['hidden', 'aria-label', 'data-tip', 'aria-expanded'],
        })
        for (let p = el.parentElement; p; p = p.parentElement) observer.observe(p, { childList: true })
      },
      keyboard ? 90 : performance.now() < warmUntil ? 45 : 170,
    )
  }
  const target = (node: EventTarget | null) =>
    node instanceof Element
      ? node.closest<HTMLElement>('[data-tip],button.swatch[aria-label],button.objectCopy')
      : null
  document.addEventListener(
    'pointerover',
    (e) => {
      if (!e.buttons && e.pointerType !== 'touch') arm(target(e.target))
    },
    true,
  )
  document.addEventListener(
    'pointerout',
    (e) => {
      if (current && (!(e.relatedTarget instanceof Node) || !current.contains(e.relatedTarget))) hide()
    },
    true,
  )
  document.addEventListener(
    'focusin',
    (e) => {
      const el = target(e.target)
      if (el?.matches(':focus-visible')) arm(el, true)
    },
    true,
  )
  document.addEventListener('focusout', hide, true)
  for (const name of ['pointerdown', 'keydown', 'scroll', 'dragstart', 'contextmenu'])
    document.addEventListener(name, hide, true)
  window.addEventListener('blur', hide)
  window.addEventListener('resize', hide)
}
