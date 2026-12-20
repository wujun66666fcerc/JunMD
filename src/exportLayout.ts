// Keep the row key with every band. Split evenly, so a last column
// never gets an entire page of its own. HTML keeps its scrollable table.
export function tableBands(root: HTMLElement) {
  for (const table of root.querySelectorAll('table')) {
    const width = table.rows[0]?.cells.length
    if (!width || width <= 10 || (width <= 12 && table.offsetWidth <= table.parentElement!.clientWidth))
      continue
    const bands = Math.ceil((width - 1) / 9)
    const original = [...table.rows]
    for (let i = 0; i < bands; i++) {
      const from = 1 + Math.floor(((width - 1) * i) / bands)
      const end = 1 + Math.floor(((width - 1) * (i + 1)) / bands)
      const part = table.cloneNode(false) as HTMLTableElement
      const caption = document.createElement('p')
      caption.className = 'bandTitle'
      caption.textContent = '第 ' + (from + 1) + '–' + end + ' 列 · 共 ' + width + ' 列'
      const head = part.createTHead(),
        body = part.createTBody()
      for (const row of original) {
        const out = (row.parentElement!.tagName === 'THEAD' ? head : body).insertRow()
        const key = row.cells[0].cloneNode(true) as HTMLElement
        if (from > 1) {
          key.querySelectorAll('mark').forEach((el) => el.replaceWith(...el.childNodes))
          key.querySelectorAll('[data-note]').forEach((el) => {
            el.removeAttribute('data-note')
            el.removeAttribute('data-pen')
          })
        }
        for (let col = from; col < end; col++) out.append(row.cells[col].cloneNode(true))
        out.prepend(key)
      }
      table.before(caption, part)
    }
    table.remove()
  }
}

function groupQuotes(root: HTMLElement, format: string) {
  // Keep a short lead-in, optional illustration and quotation together.
  // Bound the chain so a long passage can still flow over page breaks.
  for (const quote of root.querySelectorAll<HTMLElement>(
    ':scope>section:has(>.rendered>blockquote:first-child)',
  )) {
    let height = quote.offsetHeight
    let prev = quote.previousElementSibling
    const parts = [quote]
    for (let i = 0; i < 2 && prev?.matches('section:has(>.rendered>p:first-child)'); i++) {
      height += prev.clientHeight
      if (height > 480) break
      if (format === 'word') prev.classList.add('keepNext')
      parts.unshift(prev as HTMLElement)
      if (!prev.querySelector('.photo')) break
      prev = prev.previousElementSibling
    }
    if (format === 'pdf' && parts.length > 1) {
      const group = document.createElement('div')
      group.className = 'together'
      parts[0].before(group)
      group.append(...parts)
    }
  }
}

// Chromium can split the last line even with break-before:avoid on
// consecutive sections. Keep a bounded run of short paragraphs in one
// box, without disturbing list numbering or previously grouped captions.
function groupTail(root: HTMLElement, format: string, pageHeight: number) {
  const tail = root.lastElementChild
  if (!tail?.matches('section:not(.largeSheet,[data-sheet-width])')) return
  // Keep the end of a list readable even at large text sizes. Keep the
  // original list intact so numbering continues across the page boundary.
  const item = tail.querySelector(':scope>.rendered>:is(ol,ul):not(:has(~ :not(.mdLine)))>li:last-child')
  if (item) {
    const bottom = item.getBoundingClientRect().bottom
    let current: Element | null = item
    for (let i = 0; current && i < 3; i++, current = current.previousElementSibling) {
      if (bottom - current.getBoundingClientRect().top > pageHeight * (i ? 0.48 : 0.62)) break
      current.classList.add('keepWhole')
      if (current !== item) current.classList.add('keepNext')
    }
  }
  if (format === 'word') return
  const end = tail.getBoundingClientRect().bottom
  const parts: Element[] = []
  for (let el: Element | null = tail; el; el = el.previousElementSibling) {
    if (
      !el.matches('section:not(.largeSheet):has(>.rendered:only-child>p:first-child)') ||
      el.querySelector('.photo') ||
      end - el.getBoundingClientRect().top > 285
    )
      break
    parts.unshift(el)
  }
  if (!parts.length) return
  const group = document.createElement('div')
  group.className = 'together'
  parts[0].before(group)
  group.append(...parts)
}

// A forced break for a wide diagram can strand a few blocks on the
// previous sheet. Inspect the actual laid-out introduction up to the
// last heading or page boundary. Never move part of a table or list.
function balanceBefore(sheet: HTMLElement, format: string, pageHeight: number, room: number) {
  const end = sheet.getBoundingClientRect().top
  const parts: HTMLElement[] = []
  let height = 0
  for (
    let node = sheet.previousElementSibling;
    node instanceof HTMLElement;
    node = node.previousElementSibling
  ) {
    if (
      !node.matches('section:not(.largeSheet,[data-sheet-width]):has(>.rendered:only-child)') ||
      node.querySelector('table,.photo,.formula,blockquote')
    )
      break
    height = end - node.getBoundingClientRect().top
    if (height > pageHeight * 0.84) return 0
    parts.unshift(node)
    if (node.querySelector(':scope>.rendered>:is(h1,h2,h3,h4,h5,h6)')) break
  }
  const first = parts[0]
  if (!first) return 0
  const before = first.previousElementSibling
  if (
    (!before || before.matches('.largeSheet,[data-sheet-width]')) &&
    height <= Math.min(room, pageHeight * 0.55) &&
    !parts.some((el) => el.querySelector('.diagram'))
  ) {
    // The entire run between page boundaries fits on the diagram page.
    // Keep these paragraphs at their original measure and type size.
    const content = parts.map((el) => el.firstElementChild!)
    for (const part of content) part.classList.add('sheetExample')
    sheet.prepend(...content)
    parts.forEach((el) => el.remove())
    return height
  }
  if (
    !before ||
    parts.length < 2 ||
    height < pageHeight * 0.38 ||
    !first.querySelector(':scope>.rendered>:is(h1,h2,h3,h4,h5,h6)')
  )
    return 0
  // Let the actual paginator decide: a section that fits stays in
  // the remaining space, otherwise it starts on a clean line next page.
  if (
    before.matches('section:has(>.rendered>hr:first-child)') &&
    !before.querySelector('.rendered>:not(hr,.mdLine)')
  )
    parts.unshift(before as HTMLElement)
  if (format === 'word') {
    for (const part of parts.slice(0, -1)) part.classList.add('keepNext')
  } else {
    const group = document.createElement('div')
    group.className = 'balanced'
    parts[0].before(group)
    group.append(...parts)
  }
  return 0
}

export function largeSheets(root: HTMLElement, format: string, width: number, pageHeight: number) {
  if (format === 'html') return ''
  groupQuotes(root, format)
  let count = 0
  for (const section of root.querySelectorAll<HTMLElement>(':scope>section')) {
    const svg = section.querySelector<SVGSVGElement>('.diagram svg')
    const formula = section.querySelector<HTMLElement>('.formula')
    const paragraph = section.querySelector<HTMLElement>(':scope>.rendered>p:has(>.photo:only-child)')
    const img = !paragraph?.textContent?.trim() && paragraph?.querySelector<HTMLImageElement>('.photo img')
    const tall = img && img.height > 1900 && img.height > 3 * img.width ? img : undefined
    if (!svg && !formula && !tall) continue
    const box = svg?.viewBox.baseVal
    const term = formula
      ? Math.max(
          0,
          ...[...formula.querySelectorAll<HTMLElement>('.katex-html>.base')].map(
            (t) => t.getBoundingClientRect().width,
          ),
        )
      : 0
    const photoScale = tall ? Math.min(1, 2200 / tall.height) : 1
    const w = box?.width || svg?.clientWidth || (tall ? tall.width * photoScale : term + 62),
      h = box?.height || svg?.clientHeight || (tall ? tall.height * photoScale : formula?.scrollHeight || 0)
    const prev = section.previousElementSibling
    const next = section.nextElementSibling
    let titleHeight = 0
    // A fenced source example and its rendered diagram form a pair.
    // A forced break between them can leave just the last code line on A4.
    const example = svg && prev?.querySelector<HTMLElement>(':scope>.rendered:only-child:has(>.codebox)')
    const pair =
      example &&
      example.querySelector('.codeBar')?.textContent?.toLowerCase().startsWith('mermaid') &&
      example.offsetHeight < 620 &&
      example.offsetHeight + h < 1550
    if (w <= width * 1.14 && h <= 1040 && !(pair && example.offsetHeight + h > 940)) {
      if (pair && example.offsetHeight + h < 720) prev!.classList.add('keepNext')
      continue
    }
    count++
    let exampleHeight = 0
    if (pair) {
      exampleHeight = example.offsetHeight
      example.classList.add('sheetExample')
      section.prepend(example)
      prev!.remove()
      // Bring along a short lead-in and its syntax sample if they fit.
      // Leave full paragraphs, images and unrelated sections in flow.
      for (let i = 0; i < 3; i++) {
        const before = section.previousElementSibling
        const snippet = before?.querySelector<HTMLElement>(':scope>.rendered:only-child')
        if (!snippet || snippet.offsetHeight > 225 || exampleHeight + h + snippet.offsetHeight > 1650) break
        const code = snippet.querySelector(':scope>.codebox')
        // Otherwise moving the sample can strand just a heading and
        // its one-sentence introduction on the preceding page.
        const intro = before?.previousElementSibling?.matches(
          'section:has(>.rendered:only-child>:is(h1,h2,h3,h4,h5,h6):first-child)',
        )
        if (code && i === 2) break
        if (
          !code &&
          ((i > 0 && !intro) ||
            !snippet.matches(':has(>p,>blockquote)') ||
            (snippet.textContent?.length || 0) > 200 ||
            snippet.querySelector('.photo,.inlineFormula,table'))
        )
          break
        exampleHeight += snippet.offsetHeight
        snippet.classList.add('sheetExample')
        section.prepend(snippet)
        before!.remove()
        if (intro) break
      }
      // Keep a short code sample intact when only a note follows it
      // before the forced break.
      const lead = section.previousElementSibling
      if (lead?.querySelector(':scope>.rendered>blockquote')) {
        const sample = lead.previousElementSibling?.querySelector<HTMLElement>(':scope>.rendered>.codebox')
        if (sample && sample.offsetHeight + lead.clientHeight < 750) sample.classList.add('keepWhole')
      }
    }
    const heading = section.previousElementSibling
    if (heading?.matches('section:has(>.rendered:only-child>:is(h1,h2,h3,h4,h5,h6):first-child)')) {
      titleHeight = heading.clientHeight
      section.prepend(...heading.childNodes)
      heading.remove()
    }
    if (
      svg &&
      next?.matches('section:has(>.rendered>p:first-child)') &&
      !next.querySelector('.photo,.inlineFormula,table') &&
      (next.textContent?.length || 0) < 70
    ) {
      section.append(...next.childNodes)
      next.remove()
    }
    // A rule immediately before a forced page break can otherwise
    // occupy a page on its own. Keep the rule with the section it opens.
    const separator = section.previousElementSibling
    if (
      separator?.matches('section:has(>.rendered:only-child>hr:first-child)') &&
      !separator.querySelector('.rendered>:not(hr,.mdLine)')
    ) {
      section.prepend(...separator.childNodes)
      separator.remove()
      titleHeight += 30
    }
    if (svg) {
      const available = w <= width * 1.9 ? 1650 - h - titleHeight - exampleHeight : 0
      exampleHeight += balanceBefore(section, format, pageHeight, available)
    }
    if (format === 'word') {
      // Word has a 22 inch limit. Reserve the paragraph and section break.
      const ratio = Math.min(1, 1900 / w, 1720 / h)
      const maxW = Math.ceil(w * ratio),
        maxH = Math.ceil(h * ratio)
      section.dataset.sheetWidth = String(Math.max(tall ? 300 : 420, maxW + 25, exampleHeight ? width : 0))
      // Cambria Math's stacked rows are tighter than KaTeX's. Keep a
      // separate allowance for titles rather than scaling the whole page.
      section.dataset.sheetHeight = String(
        Math.min(
          1980,
          Math.max(
            130,
            formula
              ? Math.ceil(maxH * 0.84) + 40 + titleHeight
              : maxH + 155 + exampleHeight + (exampleHeight ? titleHeight : 0),
          ),
        ),
      )
      if (svg) {
        svg.style.maxWidth = 'none'
        svg.style.width = maxW + 'px'
      }
      if (formula) formula.style.fontSize = 100 * ratio + '%'
      continue
    }
    // Always paginate on a single paper size. Mixing named CSS sizes in
    // WebView2 can scale unrelated pages and offset Link rectangles.
    const factor = Math.max(1, w / (width - 8), (h + exampleHeight + (exampleHeight ? titleHeight : 0)) / 765)
    section.classList.add('largeSheet')
    section.dataset.scale = String(factor)
    section.style.setProperty('--sheet-ratio', String(1 / factor))
    section.style.setProperty(
      '--sheet-width',
      Math.min(width, Math.max(w + 10, exampleHeight ? width : 420) / factor) + 'px',
    )
    if (tall) tall.parentElement!.style.width = Math.floor(w / factor) + 'px'
    if (svg) svg.style.width = Math.floor(w / factor) + 'px'
    if (formula)
      formula.querySelector<HTMLElement>('.katex')?.style.setProperty('--print-zoom', String(1 / factor))
  }
  groupTail(root, format, pageHeight)
  return count
    ? `
  @media print{
    .paper .balanced{break-inside:avoid}
    .paper .largeSheet{break-before:page;break-after:page;break-inside:avoid}
    .largeSheet .rendered:not(.sheetExample):has(>p,>h1,>h2,>h3,>h4,>h5,>h6){text-align:center;font-size:calc(1em * var(--sheet-ratio));width:var(--sheet-width);margin-inline:auto}
    .largeSheet .diagram{margin:0 auto .6em}
    .largeSheet .sheetExample{zoom:var(--sheet-ratio);width:${width}px;margin-inline:auto}
    .paper .largeSheet .rendered>hr{width:var(--sheet-width);margin:0 auto 5px}
    .paper .largeSheet .sheetScale{display:block;width:var(--sheet-width);margin-inline:auto;height:5px;line-height:5px;font-size:5px;color:transparent;text-decoration:none}
  }`
    : ''
}
