import { annotate } from './notes'
import { wikiCaption } from './markdown'
import type { Mark } from './model'

export const noteText = (n: Mark) =>
  [n.memo, n.tags?.map((t) => '#' + t).join('  ')].filter(Boolean).join('\n')

export function exportMarks(root: HTMLElement, source: Mark[], html: boolean) {
  // The reader updates offsets as it reattaches a note. Work on copies,
  // using local numbers so that workspace identifiers never leave the app.
  const notes = source.map((n, i) => ({
    ...n,
    id: String(i),
    color: /^#[a-f0-9]{6}$/i.test(n.color) ? n.color : '#ffcf46',
  }))
  if (!notes.length) return notes
  annotate(root, notes)
  const first = new Map<string, HTMLElement>()
  for (const el of root.querySelectorAll<HTMLElement>('[data-note]')) {
    const id = el.dataset.note!
    if (!first.has(id)) first.set(id, el)
  }
  let loose: HTMLElement | undefined
  for (const n of notes) {
    const ref = first.get(n.id)
    // A picture-only note can outlive the image. Strip the implicit Wiki
    // path from its generated excerpt even in the unattached appendix.
    if (n.imagesOnly && n.quote.startsWith('图片 · ')) {
      const alt = n.quote.slice('图片 · '.length)
      if (n.pictures?.some(({ src }) => alt === src || alt.startsWith(src + '|'))) {
        const caption = wikiCaption(alt)
        n.quote = caption ? '图片 · ' + caption : '图片'
      }
    }
    if (!ref && !loose) {
      const section = document.createElement('section')
      loose = document.createElement('div')
      loose.className = 'rendered'
      const heading = document.createElement('h2')
      heading.textContent = '需重新关联的笔记'
      loose.append(heading)
      section.append(loose)
      root.append(section)
    }
    if (!ref && !html) {
      const p = document.createElement('p')
      const mark = document.createElement('mark')
      mark.dataset.note = n.id
      mark.className = n.kind
      mark.style.setProperty('--ink', n.color)
      mark.textContent = n.quote || '未定位的标记'
      p.append(mark)
      loose!.append(p)
    }
    if (!html || (ref && !noteText(n))) continue
    const details = document.createElement('details')
    details.className = 'insight'
    details.style.setProperty('--stripe', n.color)
    const summary = document.createElement('summary')
    const body = document.createElement('div')
    summary.textContent = '心得 · ' + (n.quote || '标记').slice(0, 65) + (n.quote.length > 65 ? '…' : '')
    body.textContent = [!ref ? n.quote : '', noteText(n)].filter(Boolean).join('\n')
    details.append(summary, body)
    const section = ref?.closest('section')
    if (section) section.append(details)
    else loose!.append(details)
  }
  return notes
}

export type PdfTarget = { ids: string[]; image?: boolean; link?: string; scale?: number }
export function pdfTargets(root: HTMLElement, notes: Mark[], dark: boolean) {
  const prefix = 'https://' + crypto.randomUUID() + '.invalid/'
  const targets: PdfTarget[] = []
  // The print engine computes one link rectangle per line, on the final
  // page. Temporary destinations are converted to annotations in memory.
  const link = (target: PdfTarget) => prefix + (targets.push(target) - 1)
  for (const el of root.querySelectorAll<HTMLElement>('mark[data-note],.photo[data-note]')) {
    if (el.querySelector('mark[data-note]')) continue
    const ids = [el.dataset.note!]
    for (let p = el.parentElement?.closest('mark'); p; p = p.parentElement?.closest('mark'))
      ids.push(p.dataset.note!)
    const image = el.matches('.photo')
    const existing = el.closest('a')
    if (existing) {
      if (existing.href.startsWith(prefix)) {
        const t = targets[Number(existing.href.slice(prefix.length))]
        t.ids = [...new Set([...t.ids, ...ids])]
      } else existing.href = link({ ids, image, link: existing.getAttribute('href') || undefined })
      continue
    }
    const a = document.createElement('a')
    a.href = link({ ids, image })
    a.className = 'noteRange'
    if (image) {
      a.style.display = 'block'
      a.append(...el.childNodes)
      el.append(a)
    } else {
      el.replaceWith(a)
      a.append(el)
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('.largeSheet')) {
    const a = document.createElement('a')
    a.href = link({ ids: [], scale: Number(el.dataset.scale) })
    a.className = 'sheetScale'
    a.textContent = '\u00a0'
    el.prepend(a.cloneNode(true))
    el.append(a)
    delete el.dataset.scale
  }
  return { targets, notes, prefix, dark }
}
export type PdfPlan = ReturnType<typeof pdfTargets>
