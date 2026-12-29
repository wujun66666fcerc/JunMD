import { useRef, useState } from 'react'
import { FileText, FileType2, FileCode2 } from 'lucide-react'
import { Modal } from './common'
import { host, practicing } from './bridge'
import { base, dir, docKind, stem } from './model'
import { docs, emit, hide, meta, retainedBackup, s, toast, ui } from './store'

const mdChoices = [
  ['pdf', 'pdf', FileText, 'PDF', '按阅读样式分页，保留文字、图片和链接'],
  ['word', 'docx', FileType2, 'Word 文档', '可编辑的文字、表格、代码和 Word 原生公式'],
  ['html', 'html', FileCode2, 'HTML', '图片和公式字体内嵌，可离线浏览'],
] as const

const pdfChoices = [
  ['pdf', 'pdf', FileText, '带批注 PDF', '保留原页面并将标记与心得写入标准 PDF 批注'],
  ['md', 'md', FileCode2, '批注笔记（Markdown）', '按页码汇总摘录、心得与标签'],
] as const

const htmlChoices = [
  ['md', 'md', FileCode2, '批注笔记（Markdown）', '汇总摘录、心得与标签，便于继续整理'],
] as const

type Choice = readonly [string, string, typeof FileText, string, string]

export function openExport(id: string) {
  if (!docs[id] || docs[id].missing) return
  ui.exportDoc = id
  hide()
}

export function ExportDialog({ id }: { id: string }) {
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [includeNotes, setIncludeNotes] = useState(false)
  const cancel = useRef(false)
  const writing = useRef(false)
  const m = meta(id)
  const d = docs[id]
  const kind = m?.path ? docKind(m.path) : 'md'
  const choices: readonly Choice[] = kind === 'pdf' ? pdfChoices : kind === 'html' ? htmlChoices : mdChoices
  const close = () => {
    ui.exportDoc = ''
    emit()
  }
  function dismiss() {
    cancel.current = true
    if (!writing.current) return close()
    setStatus('正在取消…')
    void host('cancelExport')
  }
  async function save([format, ext]: Choice) {
    setError('')
    setStatus('请选择保存位置…')
    try {
      const title = stem(m.name) || '未命名文档'
      const target = await host<{ path: string; hash: string } | null>('exportDestination', {
        name: title + (format === 'md' ? '-批注' : '') + '.' + ext,
        path: dir(m.path) || s.dir,
        format,
        ext,
      })
      if (!target || cancel.current) return
      let retained: string | null
      if (kind !== 'md' && format === 'md') {
        const { exportStudyNotesMarkdown } = await import('./pdfEngine')
        const content = exportStudyNotesMarkdown(m)
        writing.current = true
        setStatus('正在写入批注笔记…')
        retained = await host('export', { ...target, format: 'md', content })
      } else if (kind === 'pdf' && format === 'pdf') {
        if (!d?.url) throw Error('请先打开 PDF 文档后再导出')
        setStatus('正在写入 PDF 批注…')
        const { exportAnnotatedPdf } = await import('./pdfEngine')
        const content = await exportAnnotatedPdf(d.url, m.notes, includeNotes)
        if (cancel.current) return close()
        writing.current = true
        setStatus('正在写入文件…')
        retained = await host('export', { ...target, format: 'pdf', content, encoded: true })
      } else {
        setStatus('正在排版并检查图片…')
        const { publication } = await import('./export')
        const { content, plan } = await publication(id, title, format as 'pdf' | 'word' | 'html', includeNotes)
        if (cancel.current) return
        writing.current = true
        setStatus(format === 'pdf' ? '正在生成 PDF…' : '正在写入文件…')
        if (plan) {
          const raw = await host<string>('renderPdf', { content })
          if (cancel.current) return close()
          setStatus('正在核对页面和批注…')
          const pdf = await (await import('./pdfNotes')).finishPdf(raw, plan)
          if (cancel.current) return close()
          retained = await host('export', { ...target, format, content: pdf, encoded: true })
        } else retained = await host('export', { ...target, format, content })
      }
      close()
      if (retained) retainedBackup(retained)
      else toast('已导出 · ' + base(target.path))
    } catch (e) {
      if (cancel.current) {
        if (writing.current) close()
      } else setError(e instanceof Error ? e.message : String(e))
    } finally {
      writing.current = false
      setStatus('')
    }
  }
  return (
    <Modal title="导出文档" close={dismiss}>
      <div className="exportChoices">
        <strong title={m.name}>{m.name}</strong>
        <p>
          {practicing
            ? '可选是否带上心得。点任一格式或关闭即可完成练习，不会生成文件。'
            : kind !== 'md'
              ? '只读原文件不会改动。可导出批注汇总或带标准批注的 PDF 副本。'
              : '包含尚未保存的修改。背景图片和界面亮度不会带入文件。'}
        </p>
        {kind !== 'html' && (
          <label className="includeNotes">
            <input
              type="checkbox"
              checked={includeNotes}
              disabled={!!status || !m.notes.length}
              onChange={(e) => setIncludeNotes(e.target.checked)}
            />
            <span>
              包含心得笔记和标记（{m.notes.length}）
              <small>
                {includeNotes
                  ? '文件会包含私人心得、标签和需重新关联的摘录。'
                  : '默认只导出正文，笔记仅保存在本机。'}
              </small>
            </span>
          </label>
        )}
        {choices.map((choice) => {
          const [format, , Icon, name, description] = choice
          return (
            <button
              type="button"
              key={format}
              disabled={!!status}
              data-format={format}
              onClick={() => save(choice)}
            >
              <Icon size={22} aria-hidden="true" />
              <span>
                <b>{name}</b>
                <small>{description}</small>
              </span>
            </button>
          )
        })}
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
