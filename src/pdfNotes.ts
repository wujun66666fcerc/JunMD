import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFPage,
} from 'pdf-lib'
import { noteText, type PdfPlan } from './exportNotes'
import type { Mark } from './model'
import { decode } from './model'

const name = PDFName.of
const unicode = PDFHexString.fromText
type Rect = [number, number, number, number]

// One annotation per page and note, with independent quads for wrapped
// lines. Include a normal appearance for viewers which don't synthesize it.
function annotatePage(page: PDFPage, n: Mark, rects: Rect[], image: boolean, dark: boolean) {
  const ctx = page.doc.context
  const high = n.kind === 'highlight'
  const color = [1, 3, 5].map((i) => parseInt(n.color.slice(i, i + 2), 16) / 255)
  const left = Math.min(...rects.map((r) => r[0])) - 2,
    bottom = Math.min(...rects.map((r) => r[1])) - 2
  const right = Math.max(...rects.map((r) => r[2])) + 2,
    top = Math.max(...rects.map((r) => r[3])) + 2
  const alpha = high && !image ? (dark ? 0.25 : 0.4) : 1
  const blend = high && !image ? (dark ? 'Screen' : 'Multiply') : 'Normal'
  const commands = ['q /GS0 gs', color.join(' ') + ' rg', color.join(' ') + ' RG', '1.8 w']
  const quads: number[] = []
  for (const [x, y, r, t] of rects) {
    quads.push(x, t, r, t, x, y, r, y)
    if (image && high) commands.push(x - left + ' ' + (y - bottom) + ' ' + (r - x) + ' ' + (t - y) + ' re S')
    else if (high) commands.push(x - left + ' ' + (y - bottom) + ' ' + (r - x) + ' ' + (t - y) + ' re f')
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
    Subtype: image && high ? 'Square' : high ? 'Highlight' : 'Underline',
    P: page.ref,
    Rect: [left, bottom, right, top],
    C: color,
    F: 4,
    T: unicode('JunMD'),
    NM: PDFString.of(crypto.randomUUID()),
    Contents: unicode(noteText(n).replace(/\r?\n/g, '\r')),
    AP: { N: ctx.register(form) },
  })
  if (!image || !high) annot.set(name('QuadPoints'), ctx.obj(quads))
  page.node.addAnnot(ctx.register(annot))
}

export async function finishPdf(raw: string, plan: PdfPlan) {
  const doc = await PDFDocument.load(raw, { updateMetadata: false })
  const seen = new Set<string>()
  for (const page of doc.getPages()) {
    const links = page.node.Annots()
    if (!links) continue
    const ranges = new Map<string, Rect[]>()
    let scale = 1
    const edges: Rect[] = []
    for (let i = links.size() - 1; i >= 0; i--) {
      const annot = links.lookup(i, PDFDict)
      const action = annot.lookupMaybe(name('A'), PDFDict)
      const uri = action?.lookup(name('URI'))
      if (!(uri instanceof PDFString || uri instanceof PDFHexString)) continue
      const url = uri.decodeText()
      if (!url.startsWith(plan.prefix)) continue
      const target = plan.targets[Number(url.slice(plan.prefix.length))]
      if (!target) throw Error('无法识别 PDF 批注位置，文件未导出。')
      const r = annot.lookup(name('Rect'), PDFArray)
      const rect = [0, 1, 2, 3].map((j) => r.lookup(j, PDFNumber).asNumber()) as Rect
      if (target.link) {
        if (target.link.startsWith('#')) {
          annot.delete(name('A'))
          annot.set(name('Dest'), PDFString.of(encodeURIComponent(decode(target.link.slice(1)))))
        } else action!.set(name('URI'), PDFString.of(target.link.replace(/[()\\]/g, '\\$&')))
      } else {
        const ref = links.get(i)
        links.remove(i)
        if (ref instanceof PDFRef) doc.context.delete(ref)
      }
      // Chromium emits a hairline link on the preceding page at a forced
      // break. It must not change that page's bounds or note coordinates.
      if (rect[3] - rect[1] < 0.8 || rect[2] <= rect[0]) continue
      if (target.scale) {
        edges.push(rect)
        scale = target.scale
      }
      for (const id of target.ids) {
        const key = id + (target.image ? 'i' : 't')
        if (!ranges.has(key)) ranges.set(key, [])
        ranges.get(key)!.unshift(rect)
        seen.add(id)
      }
    }
    // Use the printed bounds of the figure, including its caption.
    if (edges.length !== 2) scale = 1
    else {
      if (scale > 1) page.scale(scale, scale)
      const w = page.getWidth()
      const b = Math.max(0, Math.min(...edges.map((r) => r[1])) * scale - 40)
      const h = Math.min(page.getHeight(), Math.max(...edges.map((r) => r[3])) * scale + 40) - b
      const crop = Math.min(w, Math.max(395, (edges[0][2] - edges[0][0]) * scale + 92))
      page.setMediaBox((w - crop) / 2, b, crop, h)
      page.setCropBox((w - crop) / 2, b, crop, h)
    }
    for (const [key, rects] of ranges) {
      const n = plan.notes[Number(key.slice(0, -1))]
      annotatePage(
        page,
        n,
        rects.map((r) => r.map((x) => x * scale) as Rect),
        key.endsWith('i'),
        plan.dark,
      )
    }
  }
  if (plan.notes.some((n) => !seen.has(n.id)))
    throw Error('未能完整定位 PDF 批注，请检查标记范围。文件未导出。')
  return doc.saveAsBase64({ useObjectStreams: false })
}
