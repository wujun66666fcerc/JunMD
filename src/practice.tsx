import { createRoot } from 'react-dom/client'
import { connectPractice } from './bridge'
import { transfer } from './content'
import { adjacentSection } from './cursor'
import { zoomKey } from './codeZoom'
import { openExport } from './exportDialog'
import { mediaItem } from './mediaDrag'
import { moveMedia } from './mediaMove'
import { flatten, move, panes } from './model'
import { demonstrateSwap } from './paneDrag'
import { binding } from './shortcuts'
import {
  actions,
  active,
  change,
  docs,
  edit,
  emit,
  files,
  hide,
  managed,
  meta,
  mode,
  open,
  record,
  s,
  select,
  split,
  toast,
  ui,
} from './store'
import type { Step } from './tourSteps'
import type { Practice, PracticeFrame } from './tourWindow'
import { Batch, Chat, Guide, type Cue, type Mixed } from './tourEffects'

const lake = new URL('lake.svg', location.href).href
const names = ['装备清单', '路线备忘', '环湖骑行']
const paths = names.map((n) => '练习/' + n + '.md')
const sample = [
  '# 装备清单\n\n- [x] 头盔和手套\n- [x] 饮用水\n- [ ] 相机和备用电池\n- [ ] 骑行灯',
  '# 路线备忘\n\n沿湖骑行，途中有两处补给点。\n\n## 北岸\n\n从木桥向西，穿过松林。\n\n## 栈桥\n\n这里适合看落日。',
  '# 环湖骑行\n\n周六从湖东出发，沿北岸骑行。\n\n![湖畔晚霞|480](' +
    lake +
    ')\n\n傍晚回到栈桥看落日。\n\n## 骑行数据\n\n平均速度：约 16 km/h。\n\n计算公式 $v=\\frac{s}{t}$\n\n## 行前准备\n\n带上水和相机，出发前检查车灯。',
]
const photoPosition = '周六从湖东出发，'
const formulaPosition = '平均速度：'
const q = (sel: string) => document.querySelector<HTMLElement>(sel)
const tool = (name: string) => q('.top [aria-label="' + name + '"]')
const row = (doc: string) => document.getElementById(managed(doc)?.id || '')
const treeOrder = () =>
  flatten(s.tree)
    .map(({ node, parents }) => [node.id, parents.at(-1)].join('/'))
    .join(',')
const byText = (selector: string, text: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(selector)).find((n) => n.textContent?.includes(text))
function fill(input: HTMLTextAreaElement | HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
function selectText(start: HTMLElement, end: HTMLElement) {
  const range = document.createRange()
  range.setStart(start, 0)
  range.setEnd(end, end.childNodes.length)
  const sel = getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  end.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  return range
}
function mixedSelection() {
  const sel = getSelection()
  const image = q('.paper .photo img')
  if (!image || !sel?.rangeCount || !sel.toString().trim()) return
  const range = sel.getRangeAt(0)
  if (range.intersectsNode(image) && image.closest('.paper')?.contains(range.commonAncestorContainer))
    return range
}
function selectExample() {
  const section = q('.paper .photo')?.closest('section')
  if (!section) return
  const start = adjacentSection(section, true),
    end = adjacentSection(section, false)
  if (start instanceof HTMLElement && end instanceof HTMLElement) selectText(start, end)
}

export function startPractice() {
  const frame = window.frameElement as PracticeFrame
  const api = frame?.practice
  if (!api) throw Error('缺少练习窗口')
  const content = new Map(paths.map((path, i) => [path, sample[i]]))
  const guide = new PracticeGuide(api)
  connectPractice(async (op, args) => {
    const data = args as Mixed & { path: string; text: string }
    switch (op) {
      case 'state':
      case 'title':
        return
      case 'read': {
        const text = content.get(data.path)
        if (text === undefined) throw Error('练习文档不存在')
        return { text, encoding: 'utf-8', hash: text }
      }
      case 'save':
        content.set(data.path, data.text)
        return data.text
      case 'copy':
        if (data.images?.length && data.parts?.some((part) => part.trim())) guide.copied(data)
        else if (guide.step === 'copy') toast('把文字和图片一起选中，再复制')
        return
      case 'choose':
      case 'drop':
        return []
      case 'exportDestination':
        guide.finish()
        return null
      case 'destination':
      case 'chooseFolder':
        return null
      default:
        throw Error('此操作请退出引导后使用')
    }
  })
  ui.version = api.version
  s.prefs.theme = api.theme
  s.shortcuts = api.shortcuts
  s.width = Math.min(238, Math.max(186, innerWidth * 0.21))
  active().outline = innerWidth >= 1160
  ui.loaded = true
  document.documentElement.classList.add('practicing')
  s.tree[0].children.push({ id: 'ride-folder', name: '周末出行', children: [] })
  emit()
  guide.start()
}

class PracticeGuide {
  private index = 0
  private playing = false
  private busy = false
  private started = 0
  private paneOrder = ''
  private initial = ''
  private opened = false
  private aligned = false
  private lastDropY?: number
  private held = false
  private uploaded = 0
  private mixed?: Mixed
  private zoom = 100
  private overlay = createRoot(document.body.appendChild(document.createElement('div')))
  private placement = { current: null as ((cue: Cue) => void) | null }
  private timer = 0
  private ride = record(paths[2]).id
  private pack = record(paths[0]).id
  private route = record(paths[1]).id
  constructor(private api: Practice) {}
  get step(): Step | 'done' {
    return this.api.plan[this.index] ?? 'done'
  }
  private status() {
    this.api.show({
      step: this.step,
      playing: this.playing,
      finished: this.step === 'done',
      progress: (this.index + 1) / (this.api.plan.length + 1),
    })
  }
  start() {
    this.api.toggle = () => {
      this.playing = !this.playing
      this.started = performance.now()
      this.status()
    }
    this.api.skip = () => {
      this.pause()
      this.next()
    }
    window.addEventListener(
      'pointerdown',
      (e) => {
        this.pause()
        this.held = !(e.target as Element).closest('.tourHints')
        document.body.classList.toggle('tourHeld', this.held)
      },
      true,
    )
    for (const type of ['pointerup', 'pointercancel', 'blur'])
      window.addEventListener(
        type,
        () => {
          this.held = false
          document.body.classList.remove('tourHeld')
        },
        true,
      )
    window.addEventListener(
      'keydown',
      (e) => {
        if (!e.isTrusted || e.isComposing) return
        this.pause()
        if (e.key === 'Escape' && !this.held) {
          e.preventDefault()
          e.stopImmediatePropagation()
          this.api.exit()
        } else if (this.step === 'paste' && e.ctrlKey && e.key.toLowerCase() === 'v') {
          e.preventDefault()
          e.stopImmediatePropagation()
          this.next()
        }
      },
      true,
    )
    window.addEventListener(
      'drop',
      async (e) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (this.step !== 'drop' || this.busy || !e.dataTransfer?.files.length) return
        this.pause()
        this.busy = true
        try {
          this.uploaded = await this.api.importFiles([...e.dataTransfer.files])
          if (!this.uploaded) toast('请拖入 Markdown 文件')
        } catch {
          toast('打开失败，仍可使用示例练习')
        } finally {
          this.busy = false
        }
        if (this.uploaded) this.next()
      },
      true,
    )
    // Keep training Paste from consuming the real clipboard, even if a
    // clipboard manager triggers a second paste immediately after Ctrl+V.
    window.addEventListener(
      'paste',
      (e) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (this.step === 'paste') this.next()
      },
      true,
    )
    this.prepare()
    this.timer = window.setInterval(() => this.update(), 100)
  }
  private pause() {
    if (this.playing) {
      this.playing = false
      this.status()
    }
  }
  private async prepare() {
    this.busy = true
    const current = this.step
    try {
      if (current !== 'drop' && !s.started) {
        await files(paths)
        ui.toast = ''
      }
      if (ui.menu) hide()
      if (
        ['copy', 'edit', 'mark', 'inlineMemo', 'split', 'movePhoto', 'zoomFormula', 'moveFormula'].includes(
          current,
        )
      ) {
        hide()
        ui.focus = false
        s.library = true
        if (active().doc !== this.ride) await open(this.ride)
        if (!['movePhoto', 'zoomFormula', 'moveFormula'].includes(current)) mode(active(), 'read')
        actions[active().id]?.closeNote()
        getSelection()?.removeAllRanges()
        emit()
      }
      if (current === 'insert' || current === 'resize' || current === 'read' || current === 'movePhoto') {
        if (active().doc) mode(active(), 'edit')
      }
      // The copy example may have scrolled its heading above the viewport.
      // Return to the top while the paste preview closes, before placing the caret.
      if (current === 'edit')
        q('.paper')
          ?.closest('.scroll')
          ?.scrollTo({
            top: 0,
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
          })
      // Insert selects the placeholder. A live text selection takes priority
      // over a click on an image, so leave the caret at its end for resizing.
      if (current === 'resize' && getSelection()?.rangeCount) getSelection()?.collapseToEnd()
      if (current === 'zoomFormula') this.zoom = this.formulaZoom()
      if (current === 'inlineMemo') {
        // An upgrade can enter here without the earlier marking exercise.
        s.library = false
        active().outline = false
        const notes = meta(this.ride)!.notes
        if (!notes.some((n) => n.memo.trim()))
          notes.push({
            id: 'sample-memo',
            quote: '环湖骑行',
            at: 0,
            before: '',
            after: '',
            memo: '记得带相机。',
            color: '#ffcf46',
            kind: 'highlight',
            tags: [],
          })
        change()
      }
      if (this.api.plan[this.index - 1] === 'inlineMemo') {
        s.library = true
        emit()
      }
      if (current === 'notebook') {
        mode(active(), 'read')
        actions[active().id]?.closeNote()
      }
      if (current === 'search') hide()
      if (current === 'split' || (current === 'nest' && panes(s.layout).length === 1)) {
        active().outline = false
        emit()
      }
      if (['choose', 'nest', 'route', 'swap'].includes(current)) {
        if (panes(s.layout).length === 1) {
          mode(active(), 'read')
          split(active(), 'row')
        }
        const right = panes(s.layout)[1]
        if (current !== 'choose' && right.doc !== this.pack) await open(this.pack, right)
        if (current === 'nest') select(right)
        if (current === 'route' || current === 'swap') {
          if (panes(s.layout).length === 2) split(right, 'column')
          const lower = panes(s.layout)[2]
          select(lower)
          if (current === 'swap' && lower.doc !== this.route) await open(this.route, lower)
        }
      }
      if (current === 'export') hide()
      this.paneOrder = panes(s.layout)
        .map((v) => v.id)
        .join(',')
      this.initial = current === 'sort' ? treeOrder() : docs[this.ride]?.text || ''
      this.opened = false
      this.aligned = false
      this.lastDropY = undefined
      this.started = performance.now()
      if (this.api.plan[this.index - 1] === 'movePhoto' && current === 'zoomFormula') this.started += 520
      document.body.dataset.lesson = current
      this.render()
      this.status()
    } finally {
      this.busy = false
    }
  }
  private next = () => {
    if (this.busy || this.step === 'done') return
    this.index++
    // Skipping the selection should never conjure a pre-filled clipboard.
    while (!this.mixed && ['paste', 'result'].includes(this.step)) this.index++
    if (this.index >= this.api.plan.length) return this.finish()
    void this.prepare()
  }
  finish = () => {
    this.index = this.api.plan.length
    this.playing = false
    clearInterval(this.timer)
    ui.exportDoc = ''
    hide()
    document.body.dataset.lesson = 'done'
    this.render()
    this.status()
  }
  copied(data: Mixed) {
    if (this.step !== 'copy') return
    this.mixed = { images: data.images, parts: data.parts }
    actions[active().id]?.closeNote()
    this.next()
  }
  private formulaZoom() {
    return Object.values(meta(this.ride)?.formulaZoom ?? {})[0] ?? 100
  }
  private render() {
    const step = this.step
    this.overlay.render(
      <>
        {step === 'drop' && <Batch names={names} begin={this.next} />}
        {this.mixed && (step === 'paste' || step === 'result') && (
          <Chat mixed={this.mixed} pasted={step === 'result'} next={this.next} />
        )}
        {step === 'done' ? (
          <div className="tourDone">
            <strong>练习完成</strong> 退出后清除练习内容。
            <button className="primary" onClick={this.api.exit}>
              回到 JunMD
            </button>
          </div>
        ) : (
          <Guide key={step} placement={this.placement} demo={this.demonstrate} />
        )}
      </>,
    )
  }
  private show(cue: Cue) {
    if (!this.aligned && cue.target?.closest('.paper,.marginEntry') && !this.held) {
      const r = cue.target.getBoundingClientRect()
      const last = cue.end?.getBoundingClientRect() ?? r
      const top = Math.min(r.top, last.top),
        bottom = Math.max(r.bottom, last.bottom)
      if (top < 104 || bottom > innerHeight - 35) {
        const area = cue.target.closest('.scroll')
        if (area)
          area.scrollBy({
            top: (top + bottom - innerHeight - 95) / 2,
            behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth',
          })
      }
      this.aligned = true
    }
    // The source and the destination can both move while the paper scrolls
    // back into view. Never start a drag cue at a transient text position.
    if (cue.caret && cue.end) {
      const y = cue.end.getBoundingClientRect().top
      if (this.lastDropY !== y) {
        this.lastDropY = y
        return
      }
    }
    this.placement.current?.({ ...cue, step: this.step })
  }
  private update() {
    if (this.busy || this.step === 'done') return
    const elapsed = performance.now() - this.started
    if (elapsed < 100) return
    const p = active(),
      d = docs[this.ride],
      ps = panes(s.layout),
      picture = q('.paper .photo'),
      formula = q('.paper .inlineFormula'),
      ctrl = (id: Parameters<typeof binding>[0]) => binding(id, s.shortcuts)
    const show = (
      target: HTMLElement | null | undefined,
      label: string,
      key = '',
      end?: HTMLElement | null,
      detail = '',
    ) => this.show({ target: target ?? null, label, key, end, detail })
    if (this.held) return
    if (this.step === 'swap' && q('.paneSlot[data-settling]')) return
    if (this.playing && elapsed > (this.step === 'result' ? 4900 : 2900)) {
      this.demonstrate()
      return
    }
    const tab = (id: string) => q('[data-pane="' + id + '"] .paneTab')
    switch (this.step) {
      case 'drop':
        return show(q('.tourBatch'), '', '', q('.tourLanding'))
      case 'sort':
        if (treeOrder() !== this.initial) return this.next()
        return show(
          row(this.pack),
          '拖到「周末出行」归类',
          '',
          q('#ride-folder'),
          this.uploaded
            ? '已打开 ' + this.uploaded + ' 篇，退出后查看。现在用示例练习。'
            : '新文档默认放进 Home。拖到行间排序，按 Ctrl 或 Shift 多选。',
        )
      case 'copy': {
        if (mixedSelection())
          return show(
            byText('.paper p', '周六') || picture,
            '复制选中的图文',
            'Ctrl+C',
            null,
            '复制后，试试把文字和照片一起粘贴到输入框。',
          )
        return this.show({
          target: byText('.paper p', '周六') ?? picture,
          end: byText('.paper p', '傍晚'),
          label: '框选照片和前后两句话',
          action: selectExample,
        })
      }
      case 'paste':
        return show(q('.tourInput button'), '')
      case 'result':
        if (this.playing && elapsed > 2350) q('.tourChat [data-inline="true"][aria-pressed="false"]')?.click()
        return show(q('.tourChat .primary'), '')
      case 'edit':
        if (p.mode === 'edit') return this.next()
        return show(q('.paper section p'), '双击正文，就地修改', ctrl('edit'))
      case 'insert': {
        if (d?.text !== this.initial && d?.text.includes('- [ ]')) return this.next()
        const item = byText('.blocks button', '待办清单')
        if (item) return show(item, '插入待办清单', ctrl('task'), null, '这里也能加表格、代码和公式')
        const pin = q('.insertPin > button')
        if (!pin?.getClientRects().length) return show(q('.paper section p'), '单击这行文字，放好光标')
        return show(pin, '点行旁的 ＋ 插入内容', ctrl('palette'))
      }
      case 'resize':
        if (
          !picture ||
          !d ||
          (d.text !== this.initial && d.text.match(/晚霞\|\d+/)?.[0] !== this.initial.match(/晚霞\|\d+/)?.[0])
        )
          return this.next()
        if (picture.classList.contains('selected'))
          return show(q('.photo.selected [data-corner="se"]'), '向内拖动角标，等比缩小图片')
        return show(picture, '单击图片，显示四角的缩放手柄')
      case 'movePhoto':
      case 'moveFormula': {
        const photo = this.step === 'movePhoto'
        const media = photo ? picture : formula
        const position = photo ? photoPosition : formulaPosition
        const move = d?.undo.at(-1)?.move
        if (move && d.text !== this.initial && d.text.startsWith(photo ? '![湖畔晚霞' : '$v=', move.from))
          return this.next()
        return this.show({
          target: media,
          end: byText('.paper p', position),
          caret: position,
          label: photo ? '按住图片，拖到上方逗号后' : '按住行内公式，拖到上方冒号后',
          detail: '绿色竖线是插入位置，移到字间再松手。',
        })
      }
      case 'zoomFormula':
        if (this.formulaZoom() !== this.zoom) return this.next()
        return show(
          formula?.querySelector<HTMLElement>('.zoomGrip'),
          '拖动公式右下角，等比缩放',
          '',
          null,
          '按住斜线手柄，向右下方拖动。',
        )
      case 'read':
        if (p.mode === 'read') return this.next()
        return show(
          byText('.paper p', '落日') || q('.paper section p'),
          '再双击正文，回到阅读',
          ctrl('edit'),
          null,
          '修改自动保存，文件名旁的小圆点随之消失',
        )
      case 'mark':
        if (q('.bubble')) return this.next()
        if (q('.writeMemo')) return show(q('.writeMemo'), '点「写心得」记录想法')
        return show(byText('.paper section p', '落日') || q('.paper p'), '划选一句话，试试写心得')
      case 'memo':
        if (!q('.bubble') && elapsed > 350) return this.next()
        return show(
          q('.bubble'),
          '写一句话，完成后看页边',
          'Ctrl+Enter',
          null,
          '笔记只保存在本机，不写入 Markdown',
        )
      case 'inlineMemo': {
        const editor = q('.marginEdit textarea')
        if (editor) this.opened = true
        else if (this.opened) return this.next()
        if (q('.bubble')) return show(q('.bubble [aria-label="完成"]'), '先收起编辑框，再双击气泡里的字')
        return editor
          ? show(editor, '改几个字，点气泡外保存')
          : show(
              q('.marginEntry:not([hidden]) button'),
              '双击气泡里的字，在原处修改',
              '',
              null,
              '单击可打开完整编辑框，调整标记和标签。',
            )
      }
      case 'notebook':
        if (ui.notes) this.opened = true
        if (this.opened && !ui.notes) return this.next()
        if (ui.notes)
          return show(
            q('.notelist>button') || q('.notelist [aria-label="关闭"]'),
            meta(p.doc)?.notes.length ? '点摘录，回到原句' : '关闭笔记，继续体验',
          )
        return show(tool('私人笔记'), '从这里找回你的心得')
      case 'search':
        if (ui.search) this.opened = true
        if (this.opened && !ui.search) return this.next()
        if (ui.search) {
          const input = q('.global header input')
          return input ? show(input, '搜「骑行」，点结果或关闭继续') : undefined
        }
        return show(
          byText('.menu button', '全库搜索') || tool('搜索'),
          '在整个文档库中搜索',
          ctrl('search'),
          null,
          '可同时查正文、摘录、心得和标签',
        )
      case 'split':
        if (ps.length > 1) return this.next()
        return show(tool('左右分栏'), '左右分栏，对照两篇资料')
      case 'choose':
        if (ps[1]?.doc === this.pack) return this.next()
        if (ps[1] && p !== ps[1]) return show(tab(ps[1].id), '点栏头，选中右侧分区')
        return show(row(this.pack), '点「装备清单」在新栏打开', '', null, '绿色细线标出当前分区')
      case 'nest':
        if (ps.length >= 3) return this.next()
        if (ps[1] && p !== ps[1]) return show(tab(ps[1].id), '先选中要继续拆分的右栏')
        return show(tool('上下分栏'), '把右栏再分成上下两区', '', null, '每个分区都能继续左右或上下拆分。')
      case 'route':
        if (ps[2]?.doc === this.route) return this.next()
        if (ps[2] && p !== ps[2]) return show(tab(ps[2].id), '点栏头，选中右下方的分区')
        return show(row(this.route), '点「路线备忘」，在右下方打开', '', null, '三个分区可以各看一篇文档。')
      case 'swap': {
        if (ps.map((v) => v.id).join(',') !== this.paneOrder || ps.length < 2) return this.next()
        return show(
          tab(ps[1].id),
          '把「装备清单」的栏头拖到左栏',
          '',
          tab(ps[0].id),
          '松手后两个分区交换位置。',
        )
      }
      case 'preferences':
        if (ui.prefs) this.opened = true
        if (this.opened && !ui.prefs) return this.next()
        if (ui.prefs)
          return show(
            tool('阅读偏好'),
            '挑个喜欢的主题，再点这里收起',
            '',
            null,
            '字号、行距、宽度也能调。' + ctrl('focus') + ' 可专注阅读。',
          )
        return show(tool('阅读偏好'), '调整你的阅读体验')
      case 'export':
        if (ui.exportDoc) this.opened = true
        if (this.opened && !ui.exportDoc) return this.next()
        if (ui.exportDoc) {
          const box = q('.includeNotes')
          return box ? show(box, '') : undefined
        }
        return show(
          byText('.menu button', '导出') || q('.pane.active [aria-label="分区菜单"]') || q('button.filename'),
          '打开导出，看看三种格式',
          ctrl('export'),
        )
    }
  }
  private demonstrate = () => {
    if (this.busy || this.step === 'done') return
    this.started = performance.now()
    const p = active(),
      d = docs[this.ride]
    switch (this.step) {
      case 'sort': {
        const tree = move(s.tree, [managed(this.pack)?.id || ''], 'ride-folder')
        if (tree) {
          s.tree = tree
          change()
        }
        break
      }
      case 'copy': {
        const range = mixedSelection()
        if (!range) return selectExample()
        const selected = document.createElement('div')
        selected.appendChild(range.cloneContents())
        void transfer(selected, 'both', this.ride, '', true)
        return
      }
      case 'edit':
        mode(p, 'edit')
        break
      case 'insert': {
        const item = byText('.blocks button', '待办清单')
        if (item) {
          item.click()
          return
        }
        const pin = q('.insertPin > button')
        if (pin && pin.getClientRects().length) {
          pin.click()
          return
        }
        const line = q('.paper section p')
        if (line) {
          q('.paper.edit')?.focus({ preventScroll: true })
          getSelection()?.collapse(line, 0)
          return
        }
        break
      }
      case 'resize':
        if (q('.paper .photo:not(.selected) img')) {
          q('.paper .photo img')?.click()
          return
        }
        if (d) edit(d, d.text.replace(/晚霞\|\d+/, '晚霞|340'), { origin: p, from: 0 })
        break
      case 'movePhoto':
      case 'moveFormula': {
        const photo = this.step === 'movePhoto'
        const media = q(photo ? '.paper .photo' : '.paper .inlineFormula')
        const position = photo ? photoPosition : formulaPosition
        const target = d?.text.indexOf(position)
        const item = d && media && mediaItem(media, d.text)
        if (item && target >= 0) {
          const moved = moveMedia(d.text, item.index, item.token, target + position.length, true)
          if (moved) edit(d, moved.text, { origin: p, from: item.index, move: moved.move })
        }
        break
      }
      case 'zoomFormula': {
        const grip = q('.inlineFormula .zoomGrip')
        if (grip) for (let i = 0; i < 6; i++) zoomKey(grip, meta(this.ride)!, 'ArrowRight')
        break
      }
      case 'read':
        mode(p, 'read')
        break
      case 'mark': {
        const text = byText('.paper p', '落日') || q('.paper p')
        if (q('.writeMemo')) {
          q('.writeMemo')?.click()
          return
        }
        if (text) {
          selectText(text, text)
          return
        }
        break
      }
      case 'memo': {
        const field = q('.bubble textarea') as HTMLTextAreaElement
        if (field && !field.value) {
          fill(field, '带上相机，拍一张落日。')
          return
        }
        q('.bubble [aria-label="完成"]')?.click()
        break
      }
      case 'inlineMemo': {
        actions[p.id]?.closeNote()
        const button = q('.marginEntry:not([hidden]) button')
        if (!button) break
        const { left, top } = button.getBoundingClientRect()
        button.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, clientX: left + 14, clientY: top + 16 }),
        )
        requestAnimationFrame(() => {
          const editor = q('.marginEdit textarea') as HTMLTextAreaElement | null
          if (!editor || this.step !== 'inlineMemo') return
          this.opened = true
          fill(editor, '记得带上相机和备用电池。')
          setTimeout(() => editor.blur(), 850)
        })
        break
      }
      case 'notebook':
        if (!ui.notes) {
          tool('私人笔记')?.click()
          return
        }
        q('.notelist>button')?.click()
        break
      case 'search':
        if (!ui.search) {
          ui.search = true
          emit()
          return
        }
        if (!this.opened) break
        if (!q('.global input')?.matches(':placeholder-shown')) break
        fill(q('.global input') as HTMLInputElement, '骑行')
        return
      case 'split':
        split(p, 'row')
        break
      case 'choose':
        void open(this.pack, panes(s.layout)[1])
        return
      case 'nest':
        split(panes(s.layout)[1] ?? p, 'column')
        break
      case 'route':
        void open(this.route, panes(s.layout)[2])
        return
      case 'swap': {
        const ps = panes(s.layout)
        if (ps.length >= 2) return demonstrateSwap(ps[1].id, ps[0].id)
        break
      }
      case 'preferences':
        if (!ui.prefs) {
          tool('阅读偏好')?.click()
          return
        }
        break
      case 'export':
        if (!ui.exportDoc) {
          openExport(p.doc)
          return
        }
        break
    }
    this.next()
  }
}
