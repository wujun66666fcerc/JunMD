import { host } from './bridge'
import { imageSources } from './markdown'
import { dir, docKind, image, key, resolve, web, type Meta } from './model'

// Parse into an inert template. Never run the page's scripts or follow links
// to other documents while discovering offline dependencies.
function* pageResources(text: string) {
  const page = document.createElement('template')
  page.innerHTML = text
  const selector =
    'img,script,source,audio,video,link[rel~="stylesheet" i],link[rel~="icon" i],image,style,[style]'
  for (const el of page.content.querySelectorAll(selector)) {
    for (const name of ['src', 'poster', 'href', 'xlink:href']) {
      const ref = el.getAttribute(name)
      if (ref) yield ref
    }
    for (const choice of el.getAttribute('srcset')?.split(',') ?? []) yield choice.trim().split(/\s+/)[0]
    const css = (el.localName === 'style' ? el.textContent : el.getAttribute('style')) || ''
    for (const m of css.matchAll(/(?:url\(\s*|@import\s+)['"]?([^'")]+?)['"]?\s*(?:\)|;)/gi)) yield m[1]
  }
}

export async function copyImport(path: string, folders: string[], expected?: string, edits?: string) {
  const kind = docKind(path)
  const resources = new Set<string>()
  let hash = expected
  if (kind !== 'pdf') {
    const disk = await host<{ text: string; hash: string }>('inspectImport', { path })
    if (expected && expected !== disk.hash) throw Error('原文件已变化，请核对后重试')
    hash = disk.hash
    const include = (ref: string) => {
      if (kind === 'html') {
        ref = ref.trim().split(/[?#]/, 1)[0]
        if (!ref || /^(?:[\\/]|[^/]+:)/.test(ref)) return
      }
      if (web(ref)) return
      const source = resolve(ref, dir(path))
      if (/^[a-z]:\\/i.test(source) && (kind === 'html' || image(source))) resources.add(source)
    }
    for (const ref of kind === 'html' ? pageResources(disk.text) : imageSources(disk.text)) include(ref)
    if (edits !== undefined) for (const ref of imageSources(edits)) include(ref)
  }
  const result = await host<{ path: string; missing: number; redirects: Record<string, string> }>(
    'copyImport',
    { path, folders, hash, resources: [...resources] },
  )
  const imported: Meta['imported'] = { from: path }
  for (const [source, local] of Object.entries(result.redirects))
    (imported.images ??= {})[key(source)] = local
  return { path: result.path, imported, missing: result.missing }
}
