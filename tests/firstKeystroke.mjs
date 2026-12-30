import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { launch, root } from './driver.mjs'

const dir = fs.mkdtempSync(path.join(root, 'first-keystroke-'))
const file = path.join(dir, 'repro.md')
const richFile = path.join(dir, 'rich.md')
const longFile = path.join(dir, 'long1400.md')
const initial = 'First paragraph alpha beta.\n\nSecond paragraph gamma delta.\n\nThird paragraph omega.\n'
fs.writeFileSync(file, initial)
fs.writeFileSync(richFile, 'Prefix **bold word** suffix middle text.\n\nSecond paragraph end.\n')
fs.writeFileSync(
  longFile,
  Array.from({ length: 1400 }, (_, i) => `Paragraph ${i} content alpha beta gamma delta.`).join('\n\n') + '\n',
)

const failures = []
async function runCase(name, fn) {
  try {
    await fn()
    console.log('PASS', name)
  } catch (err) {
    failures.push([name, err instanceof Error ? err.message : String(err)])
    console.error('FAIL', name, err instanceof Error ? err.message : err)
  }
}

async function main() {
  // ---- Main document cases: A, B, C, D, E ----
  const app = await launch([file], path.basename(dir) + '/profile')
  const { page, errors, delay } = app
  try {
    await page.waitForSelector('.paper.read')
    const cdp = await page.context().newCDPSession(page)
    await page.keyboard.press('Control+e')
    await page.waitForSelector('.paper.live')
    await delay(100)

    await page.evaluate(() => {
      window.__sbe = 0
      const orig = Selection.prototype.setBaseAndExtent
      Selection.prototype.setBaseAndExtent = function (...args) {
        window.__sbe++
        return orig.apply(this, args)
      }
    })

    // Case A: toast expiry (emitOverlay) within 100ms of projected typing must not drop projectionTimer.
    await runCase('A_toast_expiry_preserves_projectionTimer', async () => {
      await page.evaluate(() => {
        const ps = document.querySelectorAll('.paper.live p')
        document.querySelector('.paper.live').focus()
        getSelection().setBaseAndExtent(ps[0].firstChild, 0, ps[1].firstChild, 3)
      })
      await page.keyboard.press('Control+b')
      await page.waitForSelector('.toast')
      const toastAt = performance.now()
      await page.evaluate(() => {
        const p0 = document.querySelectorAll('.paper.live p')[0]
        document.querySelector('.paper.live').focus()
        getSelection().collapse(p0.firstChild, 5)
      })
      await delay(Math.max(0, 3750 - (performance.now() - toastAt)))
      const fromBefore = Number(
        await page.evaluate(() => document.querySelectorAll('.paper.live section')[1].dataset.from),
      )
      await page.keyboard.press('KeyX')
      await delay(190)
      const toastCount = await page.locator('.toast').count()
      assert.equal(toastCount, 0, 'toast should have expired during window')
      const fromAfter = Number(
        await page.evaluate(() => document.querySelectorAll('.paper.live section')[1].dataset.from),
      )
      assert.equal(fromAfter, fromBefore + 1, `section[1].dataset.from drifted: ${fromBefore} -> ${fromAfter}`)
      await page.evaluate(() => {
        const p1 = document.querySelectorAll('.paper.live p')[1]
        document.querySelector('.paper.live').focus()
        getSelection().collapse(p1.firstChild, 0)
      })
      await delay(20)
      await page.keyboard.press('KeyY')
      await delay(180)
      const paras = await page.evaluate(() =>
        [...document.querySelectorAll('.paper.live section')].map((s) =>
          s.textContent.replaceAll('\u200b', '').trim(),
        ),
      )
      assert.equal(paras[0], 'Firstx paragraph alpha beta.')
      assert.equal(paras[1], 'ySecond paragraph gamma delta.')
      await page.keyboard.press('Control+z')
      await page.keyboard.press('Control+z')
      await delay(160)
    })

    // Case B: No redundant setBaseAndExtent on 100ms flush, Backspace, IME Process key, or bare Shift.
    await runCase('B_no_redundant_setBaseAndExtent_and_safe_IME', async () => {
      await page.evaluate(() => {
        const p = document.querySelector('.paper.live p')
        document.querySelector('.paper.live').focus()
        getSelection().collapse(p.firstChild, 5)
        window.__sbe = 0
        window.__typedNode = p.firstChild
      })
      for (const code of ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE']) {
        await page.keyboard.press(code)
        await delay(15)
      }
      await delay(180)
      const afterBurst = await page.evaluate(() => ({
        sbe: window.__sbe,
        connected: window.__typedNode.isConnected,
        text: document.querySelector('.paper.live p').textContent,
      }))
      assert.equal(afterBurst.sbe, 0, `expected 0 setBaseAndExtent on typing flush, got ${afterBurst.sbe}`)
      assert.equal(afterBurst.connected, true, 'active text node should remain connected after flush')
      assert.ok(afterBurst.text.startsWith('Firstabcde'), `unexpected text: ${afterBurst.text}`)

      // Enable pairBrackets & pairMarkdown to verify ordinary Backspace does not flush projection.
      await page.getByRole('button', { name: '设置中心', exact: true }).click()
      const dialog = page.locator('dialog[aria-label="设置中心"]')
      await dialog.waitFor()
      const switches = dialog.locator('input[type="checkbox"]')
      const count = await switches.count()
      for (let i = 0; i < count; i++) {
        const sw = switches.nth(i)
        const label = (await sw.evaluate((el) => el.closest('label')?.textContent ?? '')).trim()
        if (/配对|括号|符号/.test(label) && !(await sw.isChecked())) await sw.check()
      }
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await delay(80)

      await page.evaluate(() => {
        const p = document.querySelector('.paper.live p')
        document.querySelector('.paper.live').focus()
        getSelection().collapse(p.firstChild, 10)
        window.__sbe = 0
      })
      await page.keyboard.press('KeyF')
      await delay(20)
      await page.keyboard.press('Backspace')
      const sbeBackspace = await page.evaluate(() => window.__sbe)
      await delay(180)
      assert.equal(sbeBackspace, 0, `expected 0 setBaseAndExtent on Backspace, got ${sbeBackspace}`)

      // Windows IME first key (Process / 229) within 100ms projection window.
      await page.evaluate(() => {
        window.__sbe = 0
      })
      await page.keyboard.press('KeyG')
      await delay(20)
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'Process',
        code: 'KeyA',
        windowsVirtualKeyCode: 229,
        nativeVirtualKeyCode: 229,
      })
      const sbeProcess = await page.evaluate(() => window.__sbe)
      await cdp.send('Input.imeSetComposition', { text: 'a', selectionStart: 1, selectionEnd: 1 })
      const sbeCompositionStart = await page.evaluate(() => window.__sbe)
      await cdp.send('Input.insertText', { text: '啊' })
      await delay(180)
      const afterIme = await page.locator('.paper.live p').first().textContent()
      assert.equal(sbeProcess, 0, `expected 0 setBaseAndExtent on IME Process key, got ${sbeProcess}`)
      assert.equal(
        sbeCompositionStart,
        0,
        `expected 0 setBaseAndExtent on compositionstart, got ${sbeCompositionStart}`,
      )
      assert.ok(afterIme.includes('g啊'), `IME text missing or dropped: ${afterIme}`)

      // Bare Shift within 100ms projection window must not flush projection.
      await page.evaluate(() => {
        window.__sbe = 0
      })
      await page.keyboard.press('KeyH')
      await delay(20)
      await page.keyboard.press('Shift')
      const sbeShift = await page.evaluate(() => window.__sbe)
      await page.keyboard.press('Shift+KeyB')
      await delay(180)
      const afterShift = await page.locator('.paper.live p').first().textContent()
      assert.equal(sbeShift, 0, `expected 0 setBaseAndExtent on bare Shift, got ${sbeShift}`)
      assert.ok(afterShift.includes('hB'), `expected hB after bare Shift: ${afterShift}`)

      // Reset paragraph back to original.
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Backspace')
      await delay(80)
      await page.keyboard.insertText(initial.trimEnd())
      await delay(160)
    })

    // Case C: Cross-paragraph selection IME followed immediately by normal letter key.
    await runCase('C_cross_paragraph_ime_then_key', async () => {
      await page.evaluate(() => {
        const ps = document.querySelectorAll('.paper.live p')
        document.querySelector('.paper.live').focus()
        getSelection().setBaseAndExtent(ps[0].firstChild, 2, ps[1].firstChild, 2)
      })
      await delay(30)
      await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
      await delay(20)
      await cdp.send('Input.insertText', { text: '你' })
      await delay(120)
      await page.keyboard.press('KeyX')
      await delay(160)
      const p0 = await page.locator('.paper.live p').first().textContent()
      assert.ok(p0.includes('你x'), `expected 你x after cross-paragraph IME, got ${p0}`)
      await page.keyboard.press('Control+z')
      await page.keyboard.press('Control+z')
      await delay(160)
    })

    // Case D: Clicking .scroll / .paper margin while in live mode focuses editor and accepts first key.
    await runCase('D_click_live_margin_restores_focus_and_first_key', async () => {
      await page.evaluate(() => {
        document.querySelector('.top button')?.focus()
        getSelection()?.removeAllRanges()
      })
      await delay(30)
      const box = await page.locator('.scroll').boundingBox()
      await page.mouse.click(box.x + 8, box.y + 80)
      await delay(50)
      const before = await page.locator('.paper.live').innerText()
      await page.keyboard.press('KeyQ')
      await delay(160)
      const after = await page.locator('.paper.live').innerText()
      assert.notEqual(after, before, 'first key after clicking live margin was swallowed')
      assert.ok(after.includes('q'), `expected inserted q, got ${after}`)
      await page.keyboard.press('Control+z')
      await delay(140)
    })

    // Case E: Note bubble close, ReadingPreferences close/theme switch, and annotate() selection recovery.
    await runCase('E_bubble_prefs_theme_and_annotate_restore_focus', async () => {
      // E1: Create memo bubble, click 完成, immediately press letter.
      await page.locator('.paper.live p').first().evaluate((p) => {
        const n = p.firstChild
        document.querySelector('.paper.live').focus()
        getSelection().setBaseAndExtent(n, 0, n, 5)
        p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      await page.locator('.annotator').waitFor()
      await page.getByRole('button', { name: '写心得', exact: true }).click()
      await page.locator('.bubble textarea').fill('memo1')
      await page.getByRole('button', { name: '完成', exact: true }).click()
      await delay(80)
      const beforeBubbleDone = await page.locator('.paper.live p').first().textContent()
      await page.keyboard.press('KeyW')
      await delay(160)
      const afterBubbleDone = await page.locator('.paper.live p').first().textContent()
      assert.notEqual(afterBubbleDone, beforeBubbleDone, 'first key after clicking bubble 完成 was swallowed')

      // E2: Reopen bubble via Alt+click, close with Escape, immediately press letter.
      await page.locator('.paper.live mark').first().click({ modifiers: ['Alt'] })
      await page.locator('.bubble').waitFor()
      await page.keyboard.press('Escape')
      await delay(80)
      const beforeBubbleEsc = await page.locator('.paper.live p').first().textContent()
      await page.keyboard.press('KeyE')
      await delay(160)
      const afterBubbleEsc = await page.locator('.paper.live p').first().textContent()
      assert.notEqual(afterBubbleEsc, beforeBubbleEsc, 'first key after closing bubble with Escape was swallowed')

      // E3: Place caret in middle of p[1], open ReadingPreferences, switch to dark, press Escape -> letter inserts at exact offset.
      await page.evaluate(() => {
        const p1 = document.querySelectorAll('.paper.live p')[1]
        document.querySelector('.paper.live').focus()
        getSelection().collapse(p1.firstChild, 7)
      })
      await delay(40)
      await page.getByRole('button', { name: '阅读偏好', exact: true }).click()
      await page.locator('.preferences .themes button', { hasText: '深色' }).click()
      await delay(80)
      await page.keyboard.press('Escape')
      await delay(80)
      await page.keyboard.press('KeyK')
      await delay(160)
      const p1Dark = await page.locator('.paper.live p').nth(1).textContent()
      assert.ok(p1Dark.startsWith('Second kparagraph'), `expected k at offset 7 after theme+Escape, got ${p1Dark}`)

      // E4: Open ReadingPreferences, switch back to light, click 关闭 -> letter inserts at exact offset.
      await page.getByRole('button', { name: '阅读偏好', exact: true }).click()
      await page.locator('.preferences .themes button', { hasText: '浅色' }).click()
      await delay(80)
      await page.locator('.preferences [aria-label="关闭"]').click()
      await delay(80)
      await page.keyboard.press('KeyM')
      await delay(160)
      const p1Light = await page.locator('.paper.live p').nth(1).textContent()
      assert.ok(
        p1Light.startsWith('Second kmparagraph'),
        `expected km at offset 7 after theme+关闭, got ${p1Light}`,
      )

      // E5: Detached selection on beforeinput self-heals to lastSelection without swallowing first key,
      // and real key after removeAllRanges() is never swallowed.
      await page.evaluate(() => {
        const root = document.querySelector('.paper.live')
        const p1 = root.querySelectorAll('p')[1]
        const t = p1.firstChild.nodeType === 3 ? p1.firstChild : p1.firstChild.firstChild
        root.focus()
        getSelection().collapse(t, 9)
      })
      await delay(40)
      await page.evaluate(() => {
        getSelection().removeAllRanges()
      })
      await delay(20)
      const beforeDetached = await page.locator('.paper.live').innerText()
      await page.keyboard.press('KeyR')
      await delay(160)
      const afterDetached = await page.locator('.paper.live').innerText()
      assert.notEqual(afterDetached, beforeDetached, 'first key with detached selection was swallowed')
      assert.ok(afterDetached.includes('r'), `expected inserted r after detached selection, got ${afterDetached}`)

      // E6: beforeinput dispatched directly while selection is empty restores lastSelection and inserts text.
      await page.evaluate(() => {
        const root = document.querySelector('.paper.live')
        const p1 = root.querySelectorAll('p')[1]
        const t = p1.firstChild.nodeType === 3 ? p1.firstChild : p1.firstChild.firstChild
        root.focus()
        getSelection().collapse(t, 9)
      })
      await delay(40)
      await page.evaluate(() => {
        getSelection().removeAllRanges()
        const root = document.querySelector('.paper.live')
        root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: 'V' }))
      })
      await delay(160)
      const p1AfterBi = await page.locator('.paper.live p').nth(1).textContent()
      assert.ok(p1AfterBi.includes('V'), `expected beforeinput self-heal to insert V in p[1], got ${p1AfterBi}`)
    })

    assert.deepEqual(errors, [])
  } finally {
    await app.quit()
  }

  // ---- Case F1: Rich mixed paragraph + noteFocus keeps projected DOM node alive ----
  const richApp = await launch([richFile], path.basename(dir) + '/rich-profile')
  try {
    const { page, errors, delay } = richApp
    await page.waitForSelector('.paper.read')
    await page.keyboard.press('Control+e')
    await page.waitForSelector('.paper.live')
    await delay(80)
    await runCase('F1_mixed_noteFocus_flush_keeps_text_node', async () => {
      await page.evaluate(() => {
        const p = document.querySelector('.paper.live p')
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
        let last = null
        while (walker.nextNode()) {
          if (walker.currentNode.data.includes('middle')) {
            last = walker.currentNode
            break
          }
        }
        p.classList.add('noteFocus')
        const idx = last.data.indexOf('mid') + 3
        document.querySelector('.paper.live').focus()
        getSelection().collapse(last, idx)
        window.__mixedNode = last
      })
      await page.keyboard.press('KeyZ')
      await delay(180)
      const res = await page.evaluate(() => ({
        connected: window.__mixedNode.isConnected,
        text: document.querySelector('.paper.live p').textContent,
      }))
      assert.equal(res.connected, true, 'mixed paragraph text node was destroyed during flush')
      assert.ok(res.text.includes('midzdle'), `expected midzdle, got ${res.text}`)
    })
    assert.deepEqual(errors, [])
  } finally {
    await richApp.quit()
  }

  // ---- Case F2: 1400-block progressive doc scroll + immediate click + first key ----
  const longApp = await launch([longFile], path.basename(dir) + '/long-profile')
  try {
    const { page, errors, delay } = longApp
    await page.waitForSelector('.paper.read')
    await runCase('F2_long1400_scroll_click_first_key', async () => {
      await page.evaluate(() => {
        const sc = document.querySelector('.scroll')
        sc.scrollTop = sc.scrollHeight * 0.55
      })
      await delay(120)
      const idx = await page.evaluate(() => {
        const sc = document.querySelector('.scroll')
        const box = sc.getBoundingClientRect()
        const el = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return el?.closest('section')?.dataset.block ?? '-1'
      })
      const target = page.locator(`.paper.read section[data-block="${idx}"] p`)
      const before = await target.textContent()
      await target.dblclick()
      await page.waitForSelector('.paper.live')
      await page.keyboard.press('KeyA')
      await delay(180)
      const after = await page.locator(`.paper.live section[data-block="${idx}"] p`).textContent()
      assert.notEqual(after, before, 'first key swallowed after dblclick on 1400-block progressive doc')
    })
    assert.deepEqual(errors, [])
  } finally {
    await longApp.quit()
  }

  if (failures.length) {
    console.error('FAILED CASES:', failures)
    process.exitCode = 1
  } else {
    console.log('PASS all firstKeystroke regressions')
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
