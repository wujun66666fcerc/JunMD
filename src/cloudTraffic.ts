export type Usage = { up: number; down: number; requests: number }
export type Traffic = {
  days: { day: number; up: number; down: number }[]
  recent: { time: number; requests: number }[]
  unlimited?: boolean
}

// A local estimate, never the provider's billing period. Reserve capacity
// for a second computer and for other apps sharing the same account.
const dayAt = (time: number) => Math.floor(time / 86400000)
export function totals(traffic: Traffic, now = Date.now()) {
  const total = { up: 0, down: 0, requests: 0 }
  for (const row of traffic.days)
    if (row.day > dayAt(now) - 31) {
      total.up += row.up
      total.down += row.down
    }
  for (const row of traffic.recent) if (row.time > now - 1800000) total.requests += row.requests
  return total
}
export function recordUsage(traffic: Traffic, usage: Usage, now = Date.now()) {
  const day = dayAt(now)
  traffic.days = traffic.days.filter((row) => row.day > day - 31)
  let bucket = traffic.days.find((row) => row.day === day)
  if (!bucket) traffic.days.push((bucket = { day, up: 0, down: 0 }))
  bucket.up += usage.up
  bucket.down += usage.down
  traffic.recent = traffic.recent.filter((row) => row.time > now - 1800000)
  if (usage.requests) traffic.recent.push({ time: now, requests: usage.requests })
}
export function limits(traffic: Traffic, automatic: boolean, now = Date.now()) {
  if (!automatic || traffic.unlimited) return {}
  const used = totals(traffic, now)
  return {
    maxUp: Math.max(0, 400_000_000 - used.up),
    maxDown: Math.max(0, 1_200_000_000 - used.down),
    maxRequests: Math.max(0, 480 - used.requests),
  }
}
