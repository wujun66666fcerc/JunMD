import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'
const samples = ['甲\\|乙', '\\|方案', '末项\\|', '甲\\|\\|丙']
const source =
  '| 名称 | 日期 |\n| --- | --- |\n' +
  samples.map((s, i) => '| ' + s + ' | 时间' + i + ' |').join('\n') +
  '\n\n尾段'
const bytes = (s) => Buffer.from('\ufeff' + s.replaceAll('\n', '\r\n'))
const { page, quit, errors, key, live, save } = await openTable('规格', bytes(source))
const cells = live.locator('tbody tr td:first-child')
const bad = []
try {
  await page.locator('.paper.read td').first().dblclick()
  await live.waitFor()
  const shown = await cells.allInnerTexts()
  for (let i = 0; i < samples.length; i++) {
    const src = samples[i]
    const k = src.indexOf('\\|')
    for (const id of ['Delete', 'Backspace', 'select', 'type']) {
      await cells.nth(i).click()
      await key('Home')
      for (let n = 0; n < k; n++) await key('ArrowRight')
      if (id === 'select' || id === 'type') {
        if (id === 'select') await key('Shift+ArrowRight')
        await page.keyboard.insertText('新')
      } else {
        if (id === 'Backspace') await key('ArrowRight')
        await key(id)
      }
      const expected = source.replace(
        src,
        src.slice(0, k) + (id === 'select' ? '新' : id === 'type' ? '新\\|' : '') + src.slice(k + 2),
      )
      const actual = await save()
      const neighbor = await live.locator('tbody tr td:last-child').nth(i).innerText()
      if (!actual.equals(bytes(expected)) || neighbor.trim() !== '时间' + i)
        bad.push([i, id, actual.toString().split('\n')[i + 2].trim(), neighbor])
      if (actual.equals(bytes(source))) continue
      await key('Control+z')
      assert((await save()).equals(bytes(source)))
    }
  }
  console.log('PASS edit, select and delete escaped pipes without moving the cell boundary')
  assert.deepEqual(errors, [])
  assert.deepEqual(bad, [])
  assert.deepEqual(
    shown.map((s) => s.trim()),
    samples.map((s) => s.replaceAll('\\|', '|')),
  )
} finally {
  await quit()
}
