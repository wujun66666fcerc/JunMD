import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Mark, Meta } from './model'
import type { OutlineHeading } from './outline'
import { firstMatch, quoteOffsets } from './search'

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null

export async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = './pdfjs/pdf.worker.min.mjs'
      return mod
    })
  }
  return pdfjsPromise
}

export async function openPdfDocument(source: string | { data: Uint8Array }) {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({
    ...(typeof source === 'string' ? { url: source } : source),
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    isEvalSupported: false,
    useSystemFonts: true,
  })
  return await task.promise
}

export async function extractPdfOutline(pdfDoc: PDFDocumentProxy): Promise<OutlineHeading[]> {
  const raw = await pdfDoc.getOutline()
  if (!raw?.length) return []
  const items: OutlineHeading[] = []
  async function walk(list: typeof raw, level: number) {
    if (!list) return
    for (const node of list) {
      let pageNum = 1
      try {
        let dest = node.dest
        if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest)
        if (Array.isArray(dest) && dest[0]) {
          const index = await pdfDoc.getPageIndex(dest[0] as Parameters<PDFDocumentProxy['getPageIndex']>[0])
          pageNum = index + 1
        }
      } catch {
        // Keep page 1 fallback for malformed outline destinations.
      }
      items.push({
        level: Math.min(6, level),
        from: pageNum,
        title: (node.title || '').trim() || '未命名章节',
      })
      if (node.items?.length) await walk(node.items, level + 1)
    }
  }
  await walk(raw, 1)
  return items
}

// Lightweight per-document text cache shared between in-PDF find and global library search.
const textCache = new Map<string, string[]>()

export function cachedPdfText(docId: string, hash: string) {
  return textCache.get(docId + ':' + hash)
}

export function rememberPdfPageText(docId: string, hash: string, total: number, pageNum: number, text: string) {
  const key = docId + ':' + hash
  let pages = textCache.get(key)
  if (!pages || pages.length !== total) {
    pages = Array(total).fill('')
    textCache.set(key, pages)
    if (textCache.size > 12) {
      const oldest = textCache.keys().next().value
      if (oldest) textCache.delete(oldest)
    }
  }
  pages[pageNum - 1] = text
}

export function clearPdfTextCache(docId: string) {
  for (const key of textCache.keys()) {
    if (key.startsWith(docId + ':')) textCache.delete(key)
  }
}

export async function extractPageText(pdfDoc: PDFDocumentProxy, pageNum: number) {
  const page = await pdfDoc.getPage(pageNum)
  const content = await page.getTextContent()
  const parts: string[] = []
  for (const item of content.items) {
    if ('str' in item) {
      parts.push(item.str)
    }
  }
  return parts.join('')
}

export function exportStudyNotesMarkdown(m: Meta) {
  const lines: string[] = ['# ' + m.name.replace(/\.[^.]+$/, '') + ' · 阅读批注']
  if (m.tags.length) lines.push('', '标签：' + m.tags.map((t) => '`#' + t + '`').join(' '))
  const sorted = m.notes
    .slice()
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || (a.at < 0 ? 1e9 : a.at) - (b.at < 0 ? 1e9 : b.at))
  if (!sorted.length) {
    lines.push('', '_暂无批注或心得。_')
    return lines.join('\n') + '\n'
  }
  let currentPage = -1
  for (const n of sorted) {
    if (n.page && n.page !== currentPage) {
      currentPage = n.page
      lines.push('', '## 第 ' + currentPage + ' 页')
    } else if (!n.page && currentPage !== 0) {
      currentPage = 0
      lines.push('', '## 摘录与心得')
    }
    const pen = n.kind === 'highlight' ? '荧光笔' : '记号笔'
    const quoteLines = (n.quote || '').split(/\r?\n/).map((line) => '> ' + line)
    lines.push('', ...quoteLines)
    if (n.memo.trim()) lines.push('', n.memo.trim())
    const metaParts = [pen, ...(n.tags.length ? n.tags.map((t) => '#' + t) : [])]
    if (n.at === -1) metaParts.push('需重新关联')
    lines.push('', '_' + metaParts.join(' · ') + '_')
  }
  return lines.join('\n') + '\n'
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function noteSummary(n: Mark) {
  const parts: string[] = []
  if (n.memo.trim()) parts.push(n.memo.trim())
  if (n.tags.length) parts.push(n.tags.map((t) => '#' + t).join(' '))
  if (!parts.length && n.quote) parts.push(n.quote)
  return parts.join('\n')
}

export async function exportAnnotatedPdf(url: string, notes: Mark[], includeNotes: boolean) {
  const response = await fetch(url)
  if (!response.ok) throw Error('无法读取 PDF 原文件')
  const rawBytes = new Uint8Array(await response.arrayBuffer())
  if (!includeNotes || !notes.length) return bytesToBase64(rawBytes)

  const [{ PDFDocument, PDFHexString, PDFName, PDFString }, pdfDoc] = await Promise.all([
    import('pdf-lib'),
    openPdfDocument({ data: rawBytes.slice() }),
  ])
  try {
    const out = await PDFDocument.load(rawBytes, { updateMetadata: false })
    const pdfPages = out.getPages()
    const ctx = out.context
    const unicode = PDFHexString.fromText
    const byPage = new Map<number, Mark[]>()
    for (const n of notes) {
      const p = n.page && n.page >= 1 && n.page <= pdfPages.length ? n.page : 0
      if (!p || !n.quote.trim()) continue
      const list = byPage.get(p) ?? []
      list.push(n)
      byPage.set(p, list)
    }

    for (const [pageNum, pageNotes] of byPage) {
      const pdfPage = await pdfDoc.getPage(pageNum)
      const textContent = await pdfPage.getTextContent()
      const items: { str: string; start: number; end: number; x: number; y: number; w: number; h: number }[] = []
      let plain = ''
      for (const item of textContent.items) {
        if (!('str' in item)) continue
        const start = plain.length
        plain += item.str
        const [, , , sy, tx, ty] = item.transform
        const h = Math.max(4, Math.abs(item.height || sy || 10))
        const w = Math.max(0, item.width || 0)
        items.push({ str: item.str, start, end: plain.length, x: tx, y: ty, w, h })
      }
      const target = pdfPages[pageNum - 1]

      for (const n of pageNotes) {
        const needle = n.quote.replace(/\s+/g, '')
        if (!needle) continue
        let at = -1
        let end = -1
        if (n.at >= 0 && plain.startsWith(n.quote, n.at)) {
          at = n.at
          end = n.at + n.quote.length
        }
        if (at < 0) {
          const hit = [...quoteOffsets(plain, n.quote)]
          if (hit.length === 1) at = hit[0]
          else if (hit.length > 1)
            at = hit.reduce((best, pos) => (Math.abs(pos - n.at) < Math.abs(best - n.at) ? pos : best), hit[0])
          if (at >= 0) {
            // Walk forward through plain matching non-whitespace characters of quote.
            let matched = 0,
              k = at
            while (k < plain.length && matched < needle.length) {
              if (!/\s/.test(plain[k])) matched++
              k++
            }
            end = k
          }
        }
        if (at < 0) {
          at = firstMatch(plain, n.quote)
          if (at >= 0) end = at + n.quote.length
        }
        if (at < 0 || end <= at) continue
        const rects: [number, number, number, number][] = []
        for (const it of items) {
          if (it.end <= at || it.start >= end || !it.str.length || it.w <= 0) continue
          const ratio0 = Math.max(0, (at - it.start) / it.str.length)
          const ratio1 = Math.min(1, (end - it.start) / it.str.length)
          // item.transform is already in PDF user space (same space as target MediaBox).
          const x0 = it.x + it.w * ratio0
          const x1 = it.x + it.w * ratio1
          const y0 = it.y - 1
          const y1 = y0 + it.h + 2
          if (x1 > x0 && y1 > y0) rects.push([x0, y0, x1, y1])
        }
        if (!rects.length) continue
        const high = n.kind === 'highlight'
        const color = [1, 3, 5].map((i) => parseInt(n.color.slice(i, i + 2), 16) / 255)
        const left = Math.min(...rects.map((r) => r[0])) - 2
        const bottom = Math.min(...rects.map((r) => r[1])) - 2
        const right = Math.max(...rects.map((r) => r[2])) + 2
        const top = Math.max(...rects.map((r) => r[3])) + 2
        const alpha = high ? 0.35 : 1
        const blend = high ? 'Multiply' : 'Normal'
        const commands = ['q /GS0 gs', color.join(' ') + ' rg', color.join(' ') + ' RG', '1.8 w']
        const quads: number[] = []
        for (const [x, y, r, t] of rects) {
          quads.push(x, t, r, t, x, y, r, y)
          if (high) commands.push(x - left + ' ' + (y - bottom) + ' ' + (r - x) + ' ' + (t - y) + ' re f')
          else commands.push(x - left + ' ' + (y - bottom) + ' m ' + (r - left) + ' ' + (y - bottom) + ' l S')
        }
        const form = ctx.flateStream(commands.join('\n') + '\nQ\n', {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, right - left, top - bottom],
          Resources: { ExtGState: { GS0: { Type: 'ExtGState', ca: alpha, CA: alpha, BM: blend } } },
        })
        const annot = ctx.obj({
          Type: 'Annot',
          Subtype: high ? 'Highlight' : 'Underline',
          P: target.ref,
          Rect: [left, bottom, right, top],
          C: color,
          F: 4,
          T: unicode('JunMD'),
          NM: PDFString.of(crypto.randomUUID()),
          Contents: unicode(noteSummary(n).replace(/\r?\n/g, '\r')),
          QuadPoints: quads,
          AP: { N: ctx.register(form) },
        })
        void PDFName
        target.node.addAnnot(ctx.register(annot))
      }
    }
    const saved = await out.save()
    return bytesToBase64(saved)
  } finally {
    await pdfDoc.destroy()
  }
}
