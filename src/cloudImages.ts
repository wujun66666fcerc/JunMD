import { host } from './bridge'
import { photos, pictureFields, pictureName, type Content, type Photo } from './cloudVersions'
import { imageSources, retryPhoto } from './markdown'
import { decode, dir, key, resolve, type Meta } from './model'

// Cache parser output only. The file behind a reference can appear, change
// or disappear independently of the Markdown and must be checked every time.
const references = new WeakMap<Meta, { hash: string; names: string[] }>()
function pictureNames(text: string) {
  const names = new Map<string, string>()
  for (const src of imageSources(text)) {
    const path = decode(src)
      .replaceAll('\\', '/')
      .replace(/^(\.\/)+/, '')
    const name = pictureName(path)
    if (name && !names.has(key(name))) names.set(key(name), name)
  }
  return [...names.values()]
}

export async function inspect(m: Meta, space: string): Promise<Content | null> {
  const path = m.path,
    cached = references.get(m)
  const disk = await host<{ hash: string; modified: number; text?: string } | null>('cloudInspect', {
    space,
    path,
    known: cached?.hash,
  })
  if (!disk) return null
  const { hash, modified } = disk
  const names = cached?.hash === hash ? cached.names : pictureNames(disk.text!)
  references.set(m, { hash, names })
  const blocked = new Set(m.cloud?.unverified)
  const wanted = names.filter((name) => !blocked.has(key(name)))
  const available = wanted.length ? await host<Photo[]>('cloudPhotos', { space, path, names: wanted }) : []
  if (available.length && document.querySelector('.paper .photo.failed'))
    showPictures(available.map((p) => resolve(p.name.includes('/') ? p.name : 'img/' + p.name, dir(path))))
  return { hash, modified, ...pictureFields(available) }
}

export function protectedPictures(m: Meta) {
  if (!m.cloud?.unverified?.length) return
  const names = new Set(references.get(m)?.names.map(key))
  return m.cloud.unverified.filter((name) => names.has(name))
}

export function missingPictures(m: Meta, data: Content, remote: Content) {
  const have = new Set(photos(data).map((p) => key(p.name)))
  const used = new Set(references.get(m)?.names.map(key))
  if (data.hash === remote.hash) validateReferences(remote, used)
  return photos(remote).filter((p) => !have.has(key(p.name)) && used.has(key(p.name)))
}

function validateReferences(row: Content, names: Set<string>) {
  for (const p of row.attachments || [])
    if (!names.has(key(p.name))) throw Error('云端随文图片与文档引用不一致，已停止下载')
}

// Validate new relative paths against the received Markdown before any file
// is written. Never use the manifest to select an arbitrary local path.
export async function checkIncoming(space: string, row: Content, m?: Meta) {
  const source = await host<string>('cloudBody', { space, hash: row.hash })
  const paths = pictureNames(source)
  const names = new Set(paths.map(key))
  validateReferences(row, names)
  const supplied = new Set(photos(row).map((p) => key(p.name)))
  const old = new Set(m && references.get(m)?.names.map(key))
  for (const name of m?.cloud?.unverified || []) old.delete(name)
  const unverified = paths.filter((name) => !supplied.has(key(name)) && !old.has(key(name)))
  return { separate: !!row.attachments?.length || !!unverified.length, unverified }
}

export function showPictures(paths: string[]) {
  if (!paths.length) return
  const loaded = new Set(paths.map(key))
  for (const photo of document.querySelectorAll<HTMLElement>('.paper .photo.failed[data-path]'))
    if (loaded.has(key(photo.dataset.path!))) retryPhoto(photo)
}
