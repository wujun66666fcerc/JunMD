import type { Pane, View } from './model'

export function createPaneHistory(deps: {
  capturePane: (p: Pane) => void
  viewOf: (p: Pane) => View
  openView: (id: string, p: Pane, opts: { restore: View }) => Promise<unknown>
  change: () => void
}) {
  return async function travel(p: Pane, forward = false) {
    const from = forward ? p.future : p.past,
      to = forward ? p.past : p.future
    const item = from.at(-1)
    if (!item) return
    deps.capturePane(p)
    const origin = deps.viewOf(p)
    if (await deps.openView(item.doc, p, { restore: item })) {
      from.pop()
      to.push(origin)
      deps.change()
    }
  }
}
