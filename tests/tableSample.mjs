import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

export async function openTable(name, source) {
  const dir = fs.mkdtempSync(path.join(root, 'table-'))
  const file = path.join(dir, name + '.md')
  fs.writeFileSync(file, source)
  const client = await launch([file], path.basename(dir) + '/profile')
  const { page } = client
  const live = page.locator('.pane.active .paper.live')
  const frame = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  const key = async (k) => {
    await page.keyboard.press(k)
    await frame()
  }
  const save = async () => {
    await key('Control+s')
    await page.waitForSelector(':is(.filename, .pane.active .paneTab)[data-save-state="saved"]')
    return fs.readFileSync(file)
  }
  const paste = async (plain, html = '') => {
    await live.evaluate(
      (el, [plain, html]) => {
        const data = new DataTransfer()
        if (plain !== null) data.setData('text/plain', plain)
        if (html) data.setData('text/html', html)
        el.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
        )
      },
      [plain, html],
    )
    await frame()
  }
  return { ...client, frame, key, live, save, paste }
}
