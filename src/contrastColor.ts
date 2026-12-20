// Keep authored colors whenever possible. Only adjust low-contrast
// colors in rendered output, without changing the source.
export function contrastColor(background: string) {
  const brush = document.createElement('canvas').getContext('2d')!
  function rgb(css: string) {
    brush.fillStyle = '#222c32'
    brush.fillStyle = css.trim()
    brush.clearRect(0, 0, 1, 1)
    brush.fillRect(0, 0, 1, 1)
    return [...brush.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }
  function luminance(color: number[]) {
    const [r, g, b] = color.map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const bg = luminance(rgb(background))
  return (css: string) => {
    const original = rgb(css)
    const target = bg > 0.23 ? 0 : 255
    let color = original
    for (let i = 1; i <= 20; i++) {
      const ratio = luminance(color) / bg
      if (Math.max(ratio, 1 / ratio) >= 4.5) break
      color = original.map((v) => Math.round(v + ((target - v) * i) / 20))
    }
    return '#' + color.map((v) => v.toString(16).padStart(2, '0')).join('')
  }
}
