import { launch, root } from './driver.mjs'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
const dir = fs.mkdtempSync(path.join(root, 'new-'))
const app = await launch([], path.basename(dir) + '/user')
const { page, child, delay, shot } = app
const key = async (k) => {
  await page.keyboard.press(k)
  await delay(200)
}
const btn = async (label) => {
  await page.getByRole('button', { name: label, exact: true }).first().click()
  await delay(160)
}
const file = path.join(dir, '新稿 有空格.md')
try {
  await btn('新建文档')
  await page.waitForSelector('.live:focus')
  assert.equal(await page.locator('.sourceSide').count(), 0)
  await page.keyboard.insertText('# 新建测试')
  await key('Enter')
  await key('Enter')
  await page.keyboard.insertText('中文第一段。')
  await key('Enter')
  await key('Enter')
  await page.keyboard.insertText(
    '| 第一列 | 第二列 |\n| --- | ---: |\n| 文字 | 2 |\n\n~~~typescript\nconst test = true\n~~~\n\n$x^2+y^2$\n\n~~~mermaid\nflowchart LR\n X-->Y\n~~~\n\n~~~mermaid\nsequenceDiagram\n Alice->>Bob: 早上好\n~~~',
  )
  await page.waitForSelector('.diagram svg', { timeout: 6500 })
  assert.equal(await page.locator('.diagram svg').count(), 2)
  const src = new Resvg(fs.readFileSync('tests/sample.svg')).render().asPng().toString('base64')
  await page.evaluate((src) => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<p>说明文字</p><img src="data:image/png;base64,' + src + '">')
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
    )
  }, src)
  await delay(400)
  assert.equal(
    await page
      .locator('.photo img')
      .first()
      .evaluate((i) => i.naturalWidth),
    96,
  )
  assert(!fs.existsSync(file))
  await page.locator('.filename').click()
  const save = page.locator('.menu button').filter({ hasText: '保存…' })
  await save.click()
  await delay(800)
  const script =
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $r=[Windows.Automation.AutomationElement]::RootElement; $c=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty," +
    child.pid +
    "); $windows=$r.FindAll([Windows.Automation.TreeScope]::Children,$c);$w=$windows|Where-Object {$_.Current.ClassName -eq '#32770'} | Select-Object -First 1; if(!$w){foreach($win in $windows){$w=$win.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty,'#32770'));if($w){break}}}; if(!$w){throw 'no dialog'}; $kids=$w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition);$inputBox=$kids|Where-Object {$_.Current.AutomationId -eq '1001' -and $_.Current.ClassName -eq 'Edit'}| Select-Object -First 1; if(!$inputBox){throw 'no name field'}; Add-Type 'using System;using System.Runtime.InteropServices;public class SaveTest{[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)]public static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr wp,string lp);}'; if(!$inputBox.Current.NativeWindowHandle){throw 'no edit handle'};[SaveTest]::SendMessage([IntPtr]$inputBox.Current.NativeWindowHandle,12,[IntPtr]::Zero,'" +
    file +
    "'); $ok=$kids|Where-Object {$_.Current.AutomationId -eq '1' -and $_.Current.ClassName -eq 'Button'}|Select-Object -First 1; if(!$ok.Current.NativeWindowHandle){throw 'no ok handle'};[SaveTest]::SendMessage([IntPtr]$ok.Current.NativeWindowHandle,245,[IntPtr]::Zero,$null)"
  execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', script], { timeout: 9000 })
  await delay(750)
  const text = fs.readFileSync(file, 'utf8')
  assert(text.includes('中文第一段。') && text.includes('sequenceDiagram') && text.includes('img/jun-'))
  assert.equal(fs.readdirSync(path.join(dir, 'img')).length, 1)
  if (!(await page.locator('.tree').count())) await btn('文档库')
  await page.waitForSelector('.treeRow[aria-selected=true]')
  assert.equal(await page.locator('.treeRow[aria-selected=true]').innerText(), path.basename(file))
  await page.locator('.filename').click()
  assert.equal(
    await page
      .locator('.menu button')
      .filter({ hasText: /保存|加入文档库|在文档库中定位/ })
      .count(),
    0,
  )
  await key('Escape')
  console.log('PASS 01 new document, live preview, buffered image, first save via Windows dialog')
  await key('Control+e')
  await key('Control+e')
  await page.locator('td').first().click({ button: 'right' })
  await page.locator('.menu').getByRole('button', { name: '右侧插入列' }).click()
  await delay(160)
  assert.equal(await page.locator('th').count(), 3)
  await key('Control+z')
  assert.equal(await page.locator('th').count(), 2)
  await key('Control+y')
  assert.equal(await page.locator('th').count(), 3)
  console.log('PASS 01 table editing, undo and redo')
  await key('Control+h')
  await page.locator('.find input').first().fill('中文第一段')
  await page.locator('.find input').last().fill('已经替换')
  await btn('全部替换')
  await key('Escape')
  await delay(2500)
  assert(fs.readFileSync(file, 'utf8').includes('已经替换'))
  console.log('PASS 01 find, replace, autosave')
  await btn('左右分栏')
  await page.locator('.pane.active h1').click()
  await key('End')
  await page.keyboard.insertText('同步')
  await delay(450)
  assert((await page.locator('.paper h1').first().innerText()).includes('同步'))
  await btn('上下分栏')
  assert.equal(await page.locator('.pane').count(), 3)
  console.log('PASS 04 nested splits, same document sync')
  await key('Control+s')
  await delay(450)
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-File', 'tests/windowHandle.ps1', String(child.pid), '-Close'],
    {
      windowsHide: true,
    },
  )
  for (let i = 0; i < 40 && child.exitCode === null; i++) await delay(120)
  assert.equal(child.exitCode, 0)
  const again = await launch([], path.basename(dir) + '/user')
  try {
    await again.page.waitForSelector('.diagram svg', { timeout: 8500 })
    await again.delay(800)
    assert.equal(await again.page.locator('.diagram svg').count(), 6)
    assert.equal(await again.page.locator('.paper .katex').count(), 3)
    assert.equal(await again.page.locator('.paper table').count(), 3)
    assert.equal(
      await again.page
        .locator('.paper img')
        .first()
        .evaluate((i) => i.naturalWidth),
      96,
    )
    assert((await again.page.locator('.paper').first().innerText()).includes('已经替换'))
    console.log('PASS 01 original content and all three panes after native close and restart')
  } finally {
    await again.quit()
  }
} catch (e) {
  console.log(e.message.slice(0, 130))
  if (page.isClosed()) throw e
  console.log(
    (
      await page
        .locator('body')
        .innerText({ timeout: 1500 })
        .catch(() => '')
    ).slice(0, 350),
  )
  await shot('new-error').catch(() => {})
  process.exitCode = 1
} finally {
  await app.quit()
}
