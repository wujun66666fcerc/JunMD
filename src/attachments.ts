import { pictureName } from './cloudVersions'
import { imageSources, picturePath } from './markdown'
import { base, dir, key, resolve, type Asset, type Meta } from './model'

export function pictureNames(text: string, includeLinks = false) {
  const names = new Map<string, string>()
  for (const src of imageSources(text, includeLinks)) {
    const name = pictureName(picturePath(src))
    if (name && !names.has(key(name))) names.set(key(name), name)
  }
  return [...names.values()]
}

// The destination receives only actual image references. A deleted photo
// can still be restored by Undo, but it must not travel with a shared copy
// merely because a code sample mentions the filename.
export type HeldImages = Record<string, Asset>

// Older copies and manually relocated documents can retain a different
// document's img directory. Keep the recorded digest for all delete checks.
export function relocateImages(m: Meta) {
  if (!m.path || !m.assets.length) return false
  const parent = dir(m.path)
  let changed = false
  for (const [i, asset] of m.assets.entries()) {
    const path = resolve('img/' + base(asset.path), parent)
    if (key(path) === key(asset.path)) continue
    m.assets[i] = { ...asset, path }
    changed = true
  }
  return changed
}

// A reference introduced by the disk version belongs to that document.
// History for other images can still be used by a subsequent undo.
export function afterRefresh(held: HeldImages, text: string) {
  let rest: HeldImages | undefined
  for (const name of pictureNames(text, true)) {
    const id = key(name)
    if (!held[id]) continue
    rest ??= { ...held }
    delete rest[id]
  }
  if (!rest) return held
  return Object.keys(rest).length ? rest : undefined
}

export function prepareImages(m: Meta, held: HeldImages | undefined, text: string, path: string) {
  const folder = dir(path)
  const moving = !m.path || key(dir(m.path)) !== key(folder)
  if (!held && (!moving || !m.assets.length)) return
  const available = { ...held }
  for (const a of m.assets) {
    const name = key(base(a.path))
    if (moving) available[name] = a
    else delete available[name]
  }
  const images: Asset[] = []
  for (const name of pictureNames(text, true)) {
    const id = key(name)
    const asset = available[id]
    if (!asset) continue
    images.push(asset)
    delete available[id]
  }
  const remaining = Object.keys(available).length
  const reuse = !moving && held && remaining === Object.keys(held).length
  return { moving, images, held: reuse ? held : remaining ? available : undefined }
}

// A current picture can be edited outside JunMD. A picture restored from
// history must still match the version the user removed.
export function copySources(images: Asset[], held?: HeldImages) {
  return images.map((a) => (held?.[key(base(a.path))] === a ? a : { path: a.path, hash: '' }))
}
