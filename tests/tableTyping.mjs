import assert from 'node:assert/strict'
import { openTable } from './tableSample.mjs'

const flag = (name) => process.argv.includes('--' + name)
const count = Number(process.argv.find((s) => /^\d+$/.test(s)) ?? 400)
const row = Math.floor(count * 0.6)
const label = flag('empty') ? '' : '会议内容' + row
const line = (i, content) =>
  '| 12月' + i + '日 | ' + (i % 3 ? '待核对' : '已完成') + ' | ' + content + ' | 邮件与电话' + i + ' |'
const rows = Array.from({ length: count }, (_, i) => line(i, i === row ? label : '会议内容' + i))
const sample = (content) =>
  Buffer.from(
    '\ufeff标题\r\n\r\n| 日期 | 状态 | 备注 | 事项 |\r\n| --- | :--- | --- | ---: |\r\n' +
      rows.with(row, line(row, content)).join('\r\n') +
      '\r\n\r\n后文结束。',
  )
const burst = flag('erase')
  ? '退'.repeat(5)
  : flag('phrase')
    ? 'Plan A, 二 号。'
    : flag('ime')
      ? '日期甲乙丙'
      : flag('date')
        ? '2026-12-27 12:30'
        : '资料A12批注B23'
const expected = flag('erase') ? label.slice(0, -burst.length) : flag('replace') ? burst : label + burst
const { page, live, key, save, errors, frame, quit, delay, shot } = await openTable('年表', sample(label))
const target = page.locator('.pane.active tbody tr').nth(row).locator('td').nth(2)
const finalY = () =>
  target.evaluate((td) => {
    const n = td.querySelector('[data-run]')?.firstChild ?? td.firstChild
    const r = new Range()
    r.setStart(n, n.length - 1)
    r.setEnd(n, n.length)
    return r.getBoundingClientRect().top
  })
try {
  await page.setViewportSize({ width: 1100, height: 720 })
  const cdp = await page.context().newCDPSession(page)
  if (flag('shared')) {
    await page.locator('.paper.read td').first().waitFor()
    await page.getByRole('button', { name: '左右分栏', exact: true }).first().click()
    await page.locator('.paneTab').first().click()
    await page.locator('.pane:not(.active) tbody tr').nth(row).waitFor()
    await page
      .locator('.pane:not(.active) tbody tr')
      .nth(row - 12)
      .evaluate((tr) => {
        const td = tr.cells[2]
        tr.scrollIntoView({ block: 'center' })
        const view = td.closest('.scroll')
        const y = view.getBoundingClientRect().top + 58
        view.scrollTop += td.getBoundingClientRect().top + 19 - y
        const initial = td.getBoundingClientRect().top
        let worst = 0,
          id = 0
        const tick = () => {
          worst = Math.max(worst, Math.abs(td.getBoundingClientRect().top - initial))
          id = requestAnimationFrame(tick)
        }
        tick()
        window.peerScroll = () => {
          cancelAnimationFrame(id)
          return [initial, td.getBoundingClientRect().top, worst, td.isConnected]
        }
      })
    await frame()
  }
  await target.evaluate((td) => td.scrollIntoView({ block: 'center' }))
  await frame()
  await target.evaluate((td) => {
    td.addEventListener(
      'click',
      (e) => {
        if (e.detail !== 2) return
        const t = performance.now()
        requestAnimationFrame(() => (window.firstClickFrame = Math.round(performance.now() - t)))
      },
      true,
    )
  })
  await target.dblclick()
  await live.waitFor()
  await key('End')
  // End stops at a soft wrap in a narrow pane.
  if (flag('shared') && label) {
    await target.evaluate((td) => {
      const n = td.querySelector('[data-run]').firstChild
      getSelection().collapse(n, n.length)
    })
    await frame()
  }
  if (flag('replace')) await key('Control+a')
  const start = await target.evaluate((td) => {
    const first = td.closest('table').querySelector('tbody tr')
    const root = td.closest('.paper')
    const peer = document.querySelector('.pane:not(.active) .paper.read table')?.rows[
      td.parentElement.rowIndex
    ]?.cells[td.cellIndex]
    const ms = []
    let stale = 0,
      peak = 0,
      previous = performance.now()
    const tick = (now) => {
      peak = Math.max(peak, now - previous)
      previous = now
      id = requestAnimationFrame(tick)
    }
    let id = requestAnimationFrame(tick)
    const record = (e) => {
      if (e.isComposing) return
      const t = performance.now()
      requestAnimationFrame(() => {
        ms.push(Math.round(performance.now() - t))
        if (peer && peer.textContent !== td.querySelector('[data-run]')?.textContent) stale++
      })
    }
    root.addEventListener('beforeinput', record, true)
    root.addEventListener('compositionend', record, true)
    window.finishTyping = () => {
      root.removeEventListener('beforeinput', record, true)
      root.removeEventListener('compositionend', record, true)
      cancelAnimationFrame(id)
      return {
        ms,
        peak: Math.round(peak),
        stale,
        kept: td.isConnected && first.isConnected && (!peer || peer.isConnected),
      }
    }
    return {
      focused: td.contains(getSelection().focusNode),
      shared: !!peer,
      y: td.getBoundingClientRect().top,
    }
  })
  assert(start.focused)
  assert.equal(start.shared, flag('shared'))
  const enter = await page.evaluate(() => window.firstClickFrame)
  if (flag('slow')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (const c of burst) {
    if (flag('erase')) await page.keyboard.press('Backspace')
    else if (flag('ime')) {
      await cdp.send('Input.imeSetComposition', { text: 'shijian', selectionStart: 7, selectionEnd: 7 })
      await cdp.send('Input.insertText', { text: c })
    } else await page.keyboard.insertText(c)
    await delay(flag('spaced') ? 150 : 20)
  }
  await frame()
  if (flag('slow')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await delay(280)
  const data = await page.evaluate(() => window.finishTyping())
  const ms = data.ms
  console.log(
    'table input to next frame',
    JSON.stringify({
      count,
      enter,
      ...data,
      median: ms.toSorted((a, b) => a - b)[Math.floor(ms.length / 2)],
    }),
  )
  assert.equal(ms.length, burst.length)
  assert.equal((await target.innerText()).trim(), expected)
  if (flag('shots')) await shot('table-latency')
  await key('Control+a')
  assert.equal(await page.evaluate(() => getSelection().toString()), expected)
  assert(Math.abs((await target.boundingBox()).y - start.y) < 3)
  // The cell height can change when the natural column widths return.
  // Check the selected word on screen after the text wraps again.
  const before = await finalY()
  await key('Control+e')
  await page.locator('.pane.active .paper.read').waitFor()
  await frame()
  assert(Math.abs((await finalY()) - before) < 2)
  assert.equal(await page.locator('.paper.read table.editingTable').count(), 0)
  if (flag('shared')) {
    const [from, to, drift, connected] = await page.evaluate(() => window.peerScroll())
    assert(connected && Math.abs(to - from) < 2 && drift < 2, 'reading pane moved ' + drift + 'px')
  }
  assert((await save()).equals(sample(expected)))
  assert.deepEqual(errors, [])
  assert.equal(data.stale, 0)
  assert(data.kept)
} finally {
  await quit()
}
