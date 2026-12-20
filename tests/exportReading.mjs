// Capture real scroll positions in the actual WebView2. No stylesheet,
// cloned preview or export markup is used as the reference.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

export async function captureReading(page, dir, collectText = false) {
  const dest = path.join(dir, 'reader')
  fs.mkdirSync(dest)
  await page.setViewportSize({ width: 1600, height: 1140 })
  await page.mouse.move(1, 1)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.querySelectorAll('.paper.read img')].map((img) => img.decode()))
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  const info = await page.evaluate((collectText) => {
    const root = document.querySelector('.paper.read'),
      view = root.closest('.scroll')
    const clip = view.getBoundingClientRect()
    const first = root.querySelector('section').getBoundingClientRect()
    const width = Math.round(first.width)
    const origin = clip.top - view.scrollTop
    function bounds(rect) {
      return {
        x: Math.round(rect.x - first.left),
        y: Math.round(rect.top - origin),
        w: Math.ceil(rect.width),
        h: Math.ceil(rect.height),
      }
    }
    const elements = []
    for (const el of root.querySelectorAll(
      'h1,h2,h3,p,blockquote,.codebox pre,.codeBar,.photo img,.formula,.diagram svg,.wide',
    )) {
      const b = bounds(el.getBoundingClientRect())
      if (!b.h) continue
      const st = getComputedStyle(el)
      elements.push({
        ...b,
        tag: el.getAttribute('class') || el.tagName,
        label: (el.innerText || el.textContent || el.alt || '').slice(0, 48),
        font: st.fontFamily,
        size: parseFloat(st.fontSize),
        line: parseFloat(st.lineHeight),
        weight: st.fontWeight,
        color: st.color,
      })
    }
    const keys = {}
    const passages = []
    if (collectText) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n; (n = walker.nextNode());) {
        if (!n.data.trim() || n.parentElement.closest('[data-ui],style,script,defs,.katex')) continue
        const range = document.createRange()
        for (let at = 0; at < n.length; at += 16) {
          range.setStart(n, at)
          range.setEnd(n, Math.min(n.length, at + 16))
          const box = bounds(range.getBoundingClientRect())
          if (box.h) passages.push([n.data.slice(at, at + 16), box.y, box.h])
        }
      }
    }
    for (const el of root.querySelectorAll('h3,p,pre code,.wide td')) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n; (n = walker.nextNode());) {
        for (const hit of n.data.matchAll(
          /station\d{4}|LEG\d{4}|[RW]\d\dC\d\d|(?:DAY|POINT|COAST|TAIL|FOOT)\d{3}|(?:FORM|TABLE|GRAPH)\d\d|CODEEND/g,
        )) {
          const range = new Range()
          range.setStart(n, hit.index)
          range.setEnd(n, hit.index + hit[0].length)
          keys[hit[0]] = bounds(range.getBoundingClientRect())
        }
      }
    }
    const regions = [...root.querySelectorAll('.wide,.katex-display')].map((el, i) => ({
      i,
      ...bounds(el.getBoundingClientRect()),
      extra: el.scrollWidth - el.clientWidth,
      type: el.matches('.wide') ? 'table' : 'math',
      columns: el.querySelectorAll('thead th').length,
    }))
    return {
      width,
      size: parseFloat(getComputedStyle(root).fontSize),
      clip: {
        x: Math.floor(first.left) - 5,
        y: Math.ceil(clip.top) + 1,
        width: width + 10,
        height: Math.floor(clip.height) - 4,
      },
      total: view.scrollHeight,
      keys,
      elements,
      regions,
      passages,
    }
  }, collectText)
  assert(info.width >= 460 && info.clip.height > 600)
  const shots = []
  async function tile(y, region = -1, x = 0) {
    const at = await page.evaluate(
      async ({ y, region, x }) => {
        const root = document.querySelector('.paper.read')
        const view = root.closest('.scroll')
        const el = root.querySelectorAll('.wide,.katex-display')[region]
        view.scrollTop = y
        if (el) el.scrollLeft = x
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        return { top: view.scrollTop, dx: el?.scrollLeft || 0 }
      },
      { y, region, x },
    )
    const file = 'view-' + String(shots.length).padStart(3, '0') + '.png'
    await page.screenshot({ path: path.join(dest, file), clip: info.clip, scale: 'css', timeout: 12000 })
    shots.push({ file, region, ...at })
  }
  const stride = info.clip.height - 30
  for (let y = 0; y < info.total; y += stride) {
    await tile(y)
    if (shots.at(-1).top + info.clip.height >= info.total - 8) break
  }
  // Capture the columns and formula terms that require horizontal scrolling.
  for (const region of info.regions.filter((r) => r.extra > 3)) {
    for (let left = region.w - 60; left < region.extra + region.w - 60; left += region.w - 60) {
      for (let y = region.y - 10; y < region.y + region.h; y += stride)
        await tile(y, region.i, Math.min(left, region.extra))
    }
    await page.evaluate(
      (i) =>
        (document.querySelector('.paper.read').querySelectorAll('.wide,.katex-display')[i].scrollLeft = 0),
      region.i,
    )
  }
  await page.locator('.paper.read').evaluate((root) => (root.closest('.scroll').scrollTop = 0))
  fs.writeFileSync(path.join(dest, 'reading.json'), JSON.stringify({ ...info, shots }))
  console.log('Reading viewport', info.width, info.total, 'px, captures', shots.length)
}
