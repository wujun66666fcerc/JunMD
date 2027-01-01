import { contrastColor } from './contrastColor'
import { diagramError } from './diagramError'

let engine: typeof import('mermaid').default
let serial = Promise.resolve()

function showDiagramProblem(el: HTMLElement, line: number | undefined, reason: string, empty = false) {
  el.dataset.problem = empty ? 'empty' : 'error'
  if (line) {
    el.dataset.errorLine = String(line)
    const pre = el.querySelector('pre')!
    const lines = pre.textContent!.split('\n')
    const bad = document.createElement('span')
    bad.className = 'diagramFault'
    bad.textContent = lines[line - 1]
    pre.replaceChildren(
      line > 1 ? lines.slice(0, line - 1).join('\n') + '\n' : '',
      bad,
      line < lines.length ? '\n' + lines.slice(line).join('\n') : '',
    )
  }
  const detail = document.createElement('small')
  detail.dataset.ui = ''
  detail.className = 'diagramError'
  detail.setAttribute('role', 'status')
  detail.textContent = (line ? '图表第 ' + line + ' 行 · ' : '') + reason
  if (empty) el.replaceChildren(detail)
  else el.prepend(detail)
}

const diagramCache = new Map<string, string>()
const maxDiagramCache = 40
let diagramTheme: boolean | undefined

function applyDiagramSvg(el: HTMLElement, svg: string) {
  const template = document.createElement('template')
  template.innerHTML = svg
  template.content.querySelectorAll('.actorPopupMenu').forEach((popup) => popup.remove())
  // Mermaid's interactive menus may emit inline handlers, which
  // are not supported in a static diagram or by our CSP.
  for (const node of template.content.querySelectorAll('*'))
    for (const attr of node.getAttributeNames()) if (/^on/i.test(attr)) node.removeAttribute(attr)
  el.replaceChildren(template.content)
  // Mermaid centres the tab and the caption independently. Increasing
  // labelBoxWidth moves both by the same distance. Use the diagram's
  // left gutter when the measured text would touch the tab.
  for (const title of el.querySelectorAll<SVGTextElement>('.labelText + .loopText')) {
    const label = title.previousElementSibling!
    const tab = label.previousElementSibling
    if (!(tab instanceof SVGPolygonElement) || !tab.matches('.labelBox')) continue
    const box = tab.getBBox()
    const shift = Math.ceil(box.x + box.width + 8 - title.getBBox().x)
    if (shift <= 0) continue
    const view = title.ownerSVGElement!.viewBox.baseVal
    const extend = box.x - shift - 5 - view.x
    if (extend < 0) {
      view.x += extend
      view.width -= extend
    }
    for (const item of [tab, label]) item.setAttribute('transform', 'translate(-' + shift + ',0)')
  }
  // Batch computed-style reads before writing fill overrides.
  const updates: [SVGRectElement, string][] = []
  for (const [label, selector] of [
    [el.querySelector('.messageText'), 'rect.rect'],
    [el.querySelector('.noteText'), 'rect.note'],
  ] as const) {
    if (!label) continue
    const contrast = contrastColor(getComputedStyle(label).fill)
    for (const rect of el.querySelectorAll<SVGRectElement>(selector)) {
      const fill = getComputedStyle(rect).fill
      if (fill.startsWith('rgb(')) updates.push([rect, contrast(fill)])
    }
  }
  for (const [rect, next] of updates) rect.style.fill = next
}

export function diagrams(root: HTMLElement, dark: boolean) {
  root.querySelectorAll<HTMLElement>('.diagram:not([data-busy])').forEach((el) => {
    el.dataset.busy = '1'
    const raw = el.textContent || ''
    el.dataset.source = raw
    if (!raw.trim())
      return showDiagramProblem(el, undefined, '请在源码中输入 Mermaid 语句，例如 flowchart LR。', true)
    const cacheKey = (dark ? '1:' : '0:') + raw
    const cached = diagramCache.get(cacheKey)
    if (cached) {
      diagramCache.delete(cacheKey)
      diagramCache.set(cacheKey, cached)
      applyDiagramSvg(el, cached)
      return
    }
    serial = serial.then(async () => {
      if (!el.isConnected) return
      // Let the compositor and pending user input run between diagrams.
      if (engine && root.classList.contains('paper')) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        if (!el.isConnected) return
      }
      try {
        engine ||= (await import('mermaid')).default
        if (diagramTheme !== dark) {
          engine.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: dark ? 'dark' : 'neutral',
            suppressErrorRendering: true,
            fontFamily: 'Microsoft YaHei UI',
            flowchart: { htmlLabels: false },
            // Ask Mermaid to omit JavaScript click handlers. Static
            // diagrams keep the actor boxes without the floating menu.
            sequence: { forceMenus: true },
          })
          diagramTheme = dark
        }
        const { svg } = await engine.render('m' + crypto.randomUUID().replaceAll('-', ''), raw)
        if (diagramCache.size >= maxDiagramCache) diagramCache.delete(diagramCache.keys().next().value!)
        diagramCache.set(cacheKey, svg)
        if (el.isConnected) applyDiagramSvg(el, svg)
      } catch (error) {
        if (!el.isConnected) return
        const { line, reason } = engine
          ? diagramError(raw, error)
          : { line: undefined, reason: '未能加载本地图表组件，请检查安装文件。' }
        showDiagramProblem(el, line, reason)
      }
    })
  })
  return serial
}
