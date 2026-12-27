import { launch, root } from './driver.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(root, 'landing-'))
const file = path.join(dir, '混排光标.md')
const long = '中英混排的自动折行内容'.repeat(12)
// Right edges of decoded symbols can precede a closing marker, a soft
// break or the end of a block. The original spelling must remain intact.
const symbols = [
  ['页尾 &', '页尾 &amp;'],
  ['星光 *', '星光 \\*'],
  ['晴天 🌿', '晴天 &#x1F33F;'],
  ['题名 ©', '题名 &copy;'],
  ['海岸 &', '海岸 &amp;'],
  ['海岸 &&', '海岸 &amp;&amp;'],
  ['光影 >', '光影 &gt;'],
  ['山水 <', '山水 &lt;'],
  ['木桥 _', '木桥 \\_'],
  ['云层 &', '云层 &amp;'],
  ['竖线 |', '竖线 \\|'],
  ['春林 <', '春林 &#60;'],
  ['格内 |', '格内 \\|'],
  ['中间 f', '中间 &fjlig;'],
  ['无效 \uFFFD', '无效 &#0;'],
  ['字面 &amp;', '字面 &amp;'],
]
const original = [
  '## 章节标题',
  '',
  '- `pnpm typecheck`：**已通过**。',
  '- 核心测试：',
  '  - `src/api/contact.test.ts` 重复内容；',
  '  - **合计通过**，重复内容。',
  '- `pnpm test:unit`（全量）：本次**未通过门槛**。' + long + '自动折行后，',
  '  次行开始 `.git` 已跟踪文件和 CI workflow，两次相同的重复内容。',
  '  **非 Git 仓库**，这里有错误 `fatal: not a git repository`，属于环境缺失。',
  '  另有路径 `workbench/_components/Evidence.tsx` 以及其他项目。',
  '  末行内容，结束。',
  '',
  '1. 另一段 **粗体文字** 和 `行内代码`。  ',
  '   硬换行之后，继续书写。',
  '',
  '   第二段首行',
  '   第二段续行。',
  '',
  '> 引用开头',
  '> 嵌套的引用 **粗体引用** 继续。',
  '',
  '- [x] 完成任务',
  '  检查任务续行。',
  '',
  '6. 6',
  '2. 另一项',
  '     额外缩进的文字 **强调片段**。',
  '',
  '- 先看这里',
  '    这里也有缩进和行内 `extra`。',
  '',
  '无列表前缀',
  '   几个空格后才是正文',
  '',
  '普通文字 🌱 [地址](https://example.org/目标文字) 目标文字，$x^2$ 公式之后。',
  '换行后的文字含有 &amp; 和 \\*转义字符，实体之后。',
  '',
  '尾声。',
  '',
  '页尾 &amp;',
  '',
  '星光 \\*',
  '',
  '晴天 &#x1F33F;',
  '',
  '## 题名 &copy;',
  '',
  '海岸 &amp;&amp;',
  '紧接上行',
  '',
  '**光影 &gt;**',
  '',
  '> 山水 &lt;',
  '',
  '- 木桥 \\_',
  '',
  '云层 &amp;**后文**',
  '',
  '| 甲 | 乙 |',
  '|---|---|',
  '| 竖线 \\| | 春林 &#60; |',
  '| `格内 \\|` | 末 |',
  '',
  '中间 &fjlig;',
  '',
  '无效 &#0;',
  '',
  '行内 `字面 &amp;`',
  '',
  ...Array.from({ length: 120 }, (_, i) => '- 项目 ' + i + '\n     ' + '汉'.repeat(44) + '\n  **细节位置**'),
  '- 末尾测量\n  继续补充。',
  '',
  '结尾\n\n'.repeat(15),
].join('\n')
const disk = (text) => text.replaceAll('\n', '\r\n')
fs.writeFileSync(file, disk(original))
const { page, quit, errors, shot } = await launch([file], path.basename(dir) + '/data')
const view = page.locator('.preview .scroll')
const settle = () =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
async function finish() {
  const b = await view.boundingBox()
  await page.mouse.dblclick(b.x + 8, b.y + 12)
  await page.locator('.paper.read').waitFor()
  await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
  await settle()
}
async function position(needle, index, occurrence) {
  return page.locator('.paper.read').evaluate(
    async (root, { needle, index, occurrence }) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        const start = node.data.indexOf(needle)
        if (start === -1 || occurrence-- > 0) continue
        const v = root.closest('.scroll'),
          r = new Range()
        const after = index === needle.length
        const i = start + index - (after ? Array.from(needle).at(-1).length : 0)
        r.setStart(node, i)
        r.setEnd(node, after ? start + index : i + 1)
        v.scrollTop += r.getBoundingClientRect().top - v.getBoundingClientRect().top - v.clientHeight / 2
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))
        const b = r.getBoundingClientRect()
        const x = after ? b.right - Math.min(1.5, b.width / 6) : b.left + 1.5,
          y = b.top + b.height / 2
        const target = document.caretRangeFromPoint(x, y)
        if (target.startContainer !== node || target.startOffset !== start + index)
          throw Error(
            'Invalid fixture hit ' + needle + ' ' + index + ' ' + target.startOffset + ' ' + (start + index),
          )
        return { x, y }
      }
      throw Error('Missing target ' + needle)
    },
    { needle, index, occurrence },
  )
}
async function check(compare, needle, index = 1, occurrence = 0, sourceOccurrence = occurrence) {
  let at = -1
  for (let i = 0; i <= sourceOccurrence; i++) at = original.indexOf(needle, at + 1)
  assert.ok(at >= 0)
  return checkPosition(compare, needle, index, at + index, occurrence)
}
async function checkPosition(compare, needle, index, at, occurrence = 0) {
  const xy = await position(needle, index, occurrence)
  await page.mouse.dblclick(xy.x, xy.y)
  await page.locator(compare ? '.writer' : '.paper.live').waitFor()
  await settle()
  const actual = await page.evaluate(() => {
    const writer = document.querySelector('.writer')
    if (writer)
      return document.activeElement === writer && writer.selectionEnd === writer.selectionStart
        ? writer.selectionStart
        : -1
    const s = getSelection(),
      n = s.focusNode
    if (!s.isCollapsed || !document.activeElement.matches('.paper.live')) return -1
    const run = n?.parentElement?.closest('[data-run]')
    if (!run) return -1
    const r = new Range()
    r.selectNodeContents(run)
    r.setEnd(n, s.focusOffset)
    return Number(run.closest('section').dataset.from) + Number(run.dataset.run) + r.toString().length
  })
  assert.equal(actual, at, JSON.stringify({ compare, needle, index, occurrence, at, actual }))
  if (!compare && needle === '末尾测量') {
    const y = await page.evaluate(() => {
      const rect = getSelection().getRangeAt(0).getBoundingClientRect()
      return rect.top + rect.height / 2
    })
    assert.ok(Math.abs(y - xy.y) < 1, JSON.stringify({ xy, y }))
  }
  return at
}
const cases = [
  ['test:unit'],
  ['章节标题'],
  ['合计通过'],
  ['核心测试'],
  ['重复内容', 1, 1],
  ['重复内容', 2, 2],
  ['未通过门槛', 0],
  ['未通过门槛', 5],
  ['自动折行后'],
  ['次行开始', 0],
  ['次行开始', 1],
  ['.git', 0],
  ['.git', 4],
  ['已跟踪'],
  ['非 Git', 0],
  ['环境缺失'],
  ['Evidence.tsx', 6],
  ['末行内容'],
  ['硬换行之后', 0],
  ['第二段续行'],
  ['嵌套的引用'],
  ['粗体引用'],
  ['检查任务续行'],
  ['6', 1, 0, 1],
  ['额外缩进'],
  ['强调片段'],
  ['这里也有缩进'],
  ['几个空格'],
  ['目标文字', 1, 0, 1],
  ['公式之后'],
  ['实体之后'],
  ['竖线 ', 3],
  ['后文', 0],
  ['尾声', 2],
  ['末尾测量'],
]
try {
  await page.setViewportSize({ width: 1270, height: 820 })
  await page.locator('.paper.read li').first().waitFor()
  for (const compare of [false, true]) {
    if (compare) {
      await page.getByRole('button', { name: '设置中心', exact: true }).click()
      await page.getByRole('button', { name: '源码对照模式', exact: true }).click()
      await page.locator('dialog[aria-label="设置中心"] [aria-label="关闭"]').click()
    }
    for (const entry of cases) {
      await check(compare, ...entry)
      await finish()
    }
    for (const [rendered, raw] of symbols) {
      const start = original.indexOf(raw)
      assert.ok(start >= 0)
      const edge = await checkPosition(compare, rendered, rendered.length, start + raw.length)
      await page.keyboard.insertText('试')
      await page.keyboard.press('Control+s')
      await page.waitForFunction(() => document.querySelector('.filename')?.dataset.saveState === 'saved')
      assert.equal(fs.readFileSync(file, 'utf8'), disk(original.slice(0, edge) + '试' + original.slice(edge)))
      await page.keyboard.press('Control+z')
      await finish()
      assert.equal(fs.readFileSync(file, 'utf8'), disk(original))
    }
    assert.equal(fs.readFileSync(file, 'utf8'), disk(original))
    const at = await check(compare, '环境缺失', 2)
    await page.keyboard.insertText('实测')
    await finish()
    assert.equal(fs.readFileSync(file, 'utf8'), disk(original.slice(0, at) + '实测' + original.slice(at)))
    console.log(
      'PASS',
      compare ? 'comparison' : 'inline',
      cases.length,
      'positions,',
      symbols.length,
      'symbol edges, insertion, undo and exact CRLF save',
    )
    if (!compare) {
      const xy = await position('环境实测缺失', 4, 0)
      await page.mouse.dblclick(xy.x, xy.y)
      await page.locator('.paper.live').waitFor()
      await page.keyboard.press('Control+z')
      await finish()
      assert.equal(fs.readFileSync(file, 'utf8'), disk(original))
    }
  }
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('landing-failure')
  throw e
} finally {
  await quit()
}
