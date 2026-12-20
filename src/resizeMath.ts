export type SizeLimit = 'minimum' | 'maximum'

type CodeFit = { zoom: number; leading: number; limit?: SizeLimit }

// The zoom slider has discrete 0.1% steps. At a fixed width, larger
// fonts need progressively tighter leading to fit a requested height.
// Project the estimate onto the nearest usable step, without iterating
// over all the lines in JS. Most frames need just one measurement.
export function fitCode(
  estimate: number,
  minimum: number,
  required: (zoom: number) => number,
  previous?: { limit?: SizeLimit; prediction: number },
): CodeFit {
  // A long, narrowing listing often spends many consecutive frames at
  // minimum type size. Test the actual boundary first on those frames.
  if (previous?.limit === 'minimum' && required(minimum) < 1.36)
    return { zoom: minimum, leading: 1.36, limit: 'minimum' }
  if (previous?.limit === 'maximum' && required(200) > 2.04)
    return { zoom: 200, leading: 2.04, limit: 'maximum' }
  const leading = required(estimate)
  if (leading >= 1.36 && leading <= 2.04) return { zoom: estimate, leading }
  const grow = leading > 2.04
  const bound = grow ? 200 : minimum
  const edge = grow ? 2.04 : 1.36
  const beyond = (value: number) => (grow ? value > edge : value < edge)
  if (estimate === bound || beyond(required(bound))) {
    return { zoom: bound, leading: edge, limit: grow ? 'maximum' : 'minimum' }
  }
  let outside = Math.round(estimate * 10),
    inside = Math.round(bound * 10)
  function narrow(tick: number) {
    if (beyond(required(tick / 10))) outside = tick
    else inside = tick
  }
  // Probe near the previous wrap first. A prediction only orders the
  // measurements. Every branch still ends at the same adjacent ticks.
  if (previous && !previous.limit) {
    let probe = Math.round(previous.prediction * 10)
    for (let step = 1; step <= 9; step *= 3) {
      if (probe <= Math.min(inside, outside) || probe >= Math.max(inside, outside)) break
      narrow(probe)
      probe += Math.sign((probe === outside ? inside : outside) - probe) * step
    }
  }
  while (Math.abs(outside - inside) > 1) narrow((inside + outside) >> 1)
  const zoom = inside / 10
  const needed = required(zoom)
  if (needed >= 1.36 && needed <= 2.04) return { zoom, leading: needed }
  // An entire column of equal-length lines can wrap at once. There is
  // no normal-leading solution between those two adjacent font steps.
  // Share this gap between the two layouts, keeping glyphs readable.
  const larger = Math.max(inside, outside) / 10
  const smaller = Math.min(inside, outside) / 10
  const tight = required(larger)
  return tight >= 1.2 ? { zoom: larger, leading: tight } : { zoom: smaller, leading: required(smaller) }
}

export type MediaScale = {
  initial: number
  minimum: number
  maximum: number
  horizontal: number
  vertical: number
}

export type ResizePoint = { x: number; y: number; travel: number; value: number }

// An image or equation has one degree of freedom. Intersect the actual
// drag segment with the first attainable size. Pointer travel, scale
// and edge scrolling must all end at the SAME point on this segment.
export function projectMedia(
  scale: MediaScale,
  previous: ResizePoint,
  x: number,
  y: number,
  travel: number,
): ResizePoint {
  const raw = scale.initial + scale.horizontal * x + scale.vertical * (y + travel)
  if (raw > scale.minimum && raw < scale.maximum) return { x, y, travel, value: raw }
  const value = raw <= scale.minimum ? scale.minimum : scale.maximum
  if (value === previous.value) return previous
  const fraction = (value - previous.value) / (raw - previous.value)
  return {
    x: previous.x + (x - previous.x) * fraction,
    y: previous.y + (y - previous.y) * fraction,
    travel: previous.travel + (travel - previous.travel) * fraction,
    value,
  }
}

// While pressing past a vertical limit, leave the central third of the
// grip for incidental lateral movement. Join continuously to 1:1 travel
// before the pointer leaves the grip. Ordinary resizing is always 1:1.
export function lateralTravel(dx: number, overrun: number, gripWidth: number) {
  const span = Math.min(overrun, gripWidth / 2)
  const distance = Math.abs(dx)
  if (distance >= span) return dx
  return Math.sign(dx) * Math.max(0, (3 * distance - span) / 2)
}

// The caller derives origin from the grab and the current width. Once
// constrained, only the reachable part of an actual edge-scroll step can
// change the viewport. Horizontal reflow is never a source of scroll input.
export function scrollForCode(origin: number, anchor: number, travel: number, limit: SizeLimit | void) {
  if (!limit) return Math.max(0, anchor)
  const end = origin + travel
  return Math.max(0, Math.min(Math.max(origin, end), Math.max(Math.min(origin, end), anchor)))
}
