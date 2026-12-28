// Inspect the editor's outgoing message and acknowledge it locally.
// Selection shortcuts are synthetic, so a missing key handler cannot
// cause a native clipboard operation.
export async function copyProbe(page) {
  await page.evaluate(() => {
    const send = chrome.webview.postMessage.bind(chrome.webview)
    chrome.webview.postMessage = (m) => {
      if (m.op !== 'copy') return send(m)
      window.copyPacket = m
      chrome.webview.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result: true } }))
    }
  })
  async function capture(action) {
    await page.evaluate(() => {
      window.copyPacket = null
    })
    await action()
    await page.waitForFunction(() => !!window.copyPacket, null, { timeout: 3500 })
    return page.evaluate(() => window.copyPacket)
  }
  const selection = (root, raw = false) =>
    capture(() =>
      root.evaluate((paper, raw) => {
        paper.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'c',
            code: 'KeyC',
            ctrlKey: true,
            shiftKey: raw,
            bubbles: true,
            cancelable: true,
          }),
        )
      }, raw),
    )
  return { capture, selection }
}
