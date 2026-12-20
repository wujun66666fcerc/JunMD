import { launch, root } from './driver.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'

const dir = fs.mkdtempSync(path.join(root, 'icon-'))
const file = path.join(dir, '图标 样稿.png')
const pointer = path.join(dir, 'app-icon.id')
const activeFile = () => path.join(dir, 'app-icon-' + fs.readFileSync(pointer, 'ascii') + '.ico')
const profile = path.basename(dir)
const button = (page, name) => page.getByRole('button', { name, exact: true })
const settings = async (page, custom = false) => {
  await page.locator('.welcome').first().waitFor()
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '常规' }).waitFor()
  assert.equal(
    await button(page, custom ? '更换图片' : '选择图片').count(),
    1,
    'general settings should expose the application icon picker',
  )
}
function windowPixel(child) {
  return execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        "$ErrorActionPreference='Stop'",
        'Add-Type -AssemblyName System.Drawing',
        'Add-Type -Namespace Test -Name Icons -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);\'',
        '$h=(Get-Process -Id ' + child.pid + ').MainWindowHandle',
        '$icon=[Test.Icons]::SendMessage($h,127,[IntPtr]1,[IntPtr]::Zero)',
        '$bmp=[Drawing.Icon]::FromHandle($icon).ToBitmap()',
        // Sample inside the ivory J, away from its curved left edge.
        '$bmp.GetPixel([int]($bmp.Width*9/16),[int]($bmp.Height/2)).ToArgb().ToString("X8")',
      ].join(';'),
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 8000 },
  ).trim()
}
const crop = (page) => page.getByRole('dialog', { name: '裁剪应用图标' })
const launchApp = () => launch([], profile)
let app = await launchApp()
let saved, original, ico
try {
  const { page, shot } = app
  await settings(page)
  original = windowPixel(app.child)
  assert.equal(original, 'FFFFF6E2', 'native window should display the JunMD page mark')
  for (const selector of ['.welcome img', '.appIcon img']) {
    const colors = await page
      .locator(selector)
      .first()
      .evaluate(async (image) => {
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 256
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0, 256, 256)
        return [
          [0, 0],
          [144, 128],
          [56, 144],
        ].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data])
      })
    assert.equal(colors[0][3], 0)
    assert.deepEqual(colors[1], [255, 246, 226, 255])
    assert.ok(colors[2][1] > colors[2][0] && colors[2][1] > 170, 'jade page curl')
  }
  await shot('icon-default')
  const pick = page.locator('.appIcon input[type=file]')
  await pick.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('invalid') })
  await page.locator('.appIcon [role=alert]').waitFor()
  assert(!fs.existsSync(pointer))
  const base64 = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 960
    c.height = 320
    const g = c.getContext('2d')
    ;['#146f64', '#e48544', '#396fb7'].forEach((fill, i) => {
      g.fillStyle = fill
      g.fillRect(i * 320, 0, 320, 320)
      g.fillStyle = '#fff'
      g.beginPath()
      g.arc(160 + i * 320, 160, 105, 0, Math.PI * 2)
      g.lineWidth = 18
      g.strokeStyle = 'white'
      g.stroke()
    })
    return c.toDataURL().split(',')[1]
  })
  fs.writeFileSync(file, Buffer.from(base64, 'base64'))
  await pick.setInputFiles(file)
  await crop(page).waitFor()
  const stage = crop(page).locator('canvas').first()
  const center = () =>
    stage.evaluate((c) => [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data])
  assert.deepEqual(await center(), [228, 133, 68, 255])
  await shot('icon-crop')
  const input = page.getByRole('slider', { name: '图标缩放' })
  await input.press('End')
  assert.equal(await input.inputValue(), '500')
  await button(page, '重置裁剪').click()
  assert.equal(await input.inputValue(), '100')
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setDeviceMetricsOverride', {
    width: 605,
    height: 390,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await shot('icon-short')
  assert(
    await crop(page).evaluate((d) => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight + 1),
    'short window fits crop and controls',
  )
  await session.send('Emulation.clearDeviceMetricsOverride')
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  await session.detach()
  await page.keyboard.press('Escape')
  await crop(page).waitFor({ state: 'hidden' })
  assert(!fs.existsSync(pointer))
  assert.equal(windowPixel(app.child), original)
  await pick.setInputFiles(file)
  await stage.waitFor()
  const r = await stage.boundingBox()
  await page.mouse.move(r.x + 8, r.y + r.height / 2)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width + 15, r.y + r.height / 2, { steps: 12 })
  await page.mouse.up()
  assert.deepEqual(await center(), [20, 111, 100, 255])
  assert(await stage.evaluate((c) => document.activeElement === c))
  for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowLeft')
  assert.deepEqual(await center(), [228, 133, 68, 255])
  for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowRight')
  assert.deepEqual(await center(), [20, 111, 100, 255])
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await page.mouse.wheel(0, -160)
  await page.waitForFunction(() => Number(document.querySelector('.iconCrop input[type=range]').value) > 100)
  const at = Date.now()
  await button(page, '应用图标').click()
  await crop(page).waitFor({ state: 'hidden' })
  console.log('apply until dialog closed (ms)', Date.now() - at)
  ico = activeFile()
  saved = fs.readFileSync(ico)
  assert.equal(saved.readUInt16LE(2), 1)
  const count = saved.readUInt16LE(4)
  const sizes = Array.from({ length: count }, (_, i) => saved[6 + 16 * i] || 256)
  for (const px of [16, 24, 32, 48, 64, 128, 256]) assert(sizes.includes(px))
  assert.equal(windowPixel(app.child), 'FF146F64')
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-MTA', '-File', 'tests/appIconLink.ps1', dir],
    { windowsHide: true, stdio: 'inherit', timeout: 10000 },
  )
  assert.equal(fs.readFileSync(file).toString('base64'), base64)
  fs.unlinkSync(file)
  await shot('icon-applied')
  assert.deepEqual(app.errors, [])
  console.log('PASS icon decoding, cancel, crop, zoom, original file, ICO frames and native window')
} finally {
  await app.quit()
}
app = await launchApp()
try {
  const { page, shot } = app
  await page.waitForFunction(() => document.querySelector('.welcome img')?.naturalWidth > 0)
  assert.match(await page.locator('.welcome img').first().getAttribute('src'), /^data:image\//)
  assert.equal(windowPixel(app.child), 'FF146F64')
  await shot('icon-reopened')
  await settings(page, true)
  assert(fs.readFileSync(ico).equals(saved))
  await page.locator('.appIcon input[type=file]').setInputFiles(ico)
  await crop(page).waitFor({ timeout: 5000 })
  await button(page, '取消').click()
  await assert.rejects(app.rpc('setAppIcon', { png: 'data:image/png;base64,YmFk' }))
  assert(fs.readFileSync(ico).equals(saved))
  await page.locator('.appIcon').evaluate((el) => {
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 280
    const g = canvas.getContext('2d')
    g.fillStyle = '#396fb7'
    g.fillRect(20, 100, 80, 80)
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (n) => n.charCodeAt(0))
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([bytes], 'tall.png', { type: 'image/png' }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  await crop(page).waitFor()
  assert.equal(
    await crop(page)
      .locator('canvas')
      .first()
      .evaluate((c) => c.getContext('2d').getImageData(1, 1, 1, 1).data[3]),
    0,
  )
  await button(page, '应用图标').click()
  await crop(page).waitFor({ state: 'hidden' })
  assert.equal(windowPixel(app.child), 'FF396FB7')
  assert.notEqual(activeFile(), ico, 'a second custom icon must invalidate the Windows icon cache')
  assert(!fs.existsSync(ico))
  ico = activeFile()
  assert(!fs.readFileSync(ico).equals(saved))
  console.log('PASS failed input preserves icon, drop tall transparent image and replace')
  await button(page, '恢复默认图标').click()
  await button(page, '恢复默认图标').waitFor({ state: 'hidden' })
  assert(!fs.existsSync(ico) && !fs.existsSync(pointer))
  assert.equal(await page.locator('.welcome img').first().getAttribute('src'), 'mark.png')
  assert.equal(windowPixel(app.child), original)
  assert.deepEqual(app.errors, [])
  console.log('PASS restart without source image and restore default')
} finally {
  await app.quit()
}
fs.writeFileSync(pointer, '0000000000000000')
ico = activeFile()
fs.writeFileSync(ico, 'broken icon')
app = await launchApp()
try {
  await settings(app.page)
  assert.equal(await app.page.locator('.welcome img').first().getAttribute('src'), 'mark.png')
  await app.page.getByText('图标无法读取，请重新选图或恢复默认。').waitFor()
  await button(app.page, '恢复默认图标').click()
  await button(app.page, '恢复默认图标').waitFor({ state: 'hidden' })
  assert(!fs.existsSync(ico) && !fs.existsSync(pointer))
  assert.deepEqual(app.errors, [])
  console.log('PASS damaged icon does not block startup')
} finally {
  await app.quit()
}
