// Movement and resizing use CSS pixels per ms.
export function edgeVelocity(box: DOMRect, y: number, band = 88) {
  const zone = Math.min(band, box.height * 0.22)
  const top = y - box.top,
    bottom = box.bottom - y
  const depth = 1 - Math.max(0, Math.min(top, bottom)) / zone
  if (!(depth > 0)) return 0
  return (top < bottom ? -1 : 1) * (0.09 + 1.15 * depth * depth)
}
