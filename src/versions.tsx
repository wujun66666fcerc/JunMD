import { ChevronDown, ChevronUp } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { host } from './bridge'
import { Btn, Modal } from './common'
import {
  adoptDisk,
  ask,
  docs,
  emit,
  type FileData,
  meta,
  normalize,
  recover,
  recoveryDraft,
  save,
  ui,
  warn,
} from './store'
import { versionDiff, type Span } from './versionDiff'

type Copy = FileData & { eol: string; endings?: string[] }

function format(copy: Copy) {
  const encoding = copy.encoding === 'bom' ? 'UTF-8 BOM' : copy.encoding?.toUpperCase()
  const eol = copy.endings ? '混合换行' : copy.eol === '\r\n' ? 'CRLF' : copy.eol === '\r' ? 'CR' : 'LF'
  return copy.text.includes('\n') ? `${encoding} · ${eol}` : encoding
}

function useDisk(path: string) {
  const [reply, setReply] = useState<{ path: string; disk?: Copy; error?: string }>()
  useEffect(() => {
    if (!path) return setReply(undefined)
    let active = true
    host<FileData>('read', { path }).then(
      (data) => active && setReply({ path, disk: normalize(data) }),
      (error) => active && setReply({ path, error: error.message }),
    )
    return () => {
      active = false
    }
  }, [path])
  return reply?.path === path ? reply : { path }
}

function Column({
  title,
  copy,
  spans,
  index,
  error,
}: {
  title: string
  copy?: Copy
  spans: Span[]
  index: number
  error?: string
}) {
  const current = spans[index]
  const text = copy?.text ?? ''
  const body = []
  let offset = 0
  for (const span of spans) {
    const value = text.slice(span.from, span.to)
    body.push(text.slice(offset, span.from))
    body.push(
      <mark
        key={span.from}
        aria-current={span === current}
        data-gap={!value || value.startsWith('\n') || undefined}
      >
        {value}
      </mark>,
    )
    offset = span.to
  }
  body.push(text.slice(offset))
  return (
    <section>
      <div className="versionHeading">
        <strong>{title}</strong>
        {current && <span>第 {current.line} 行</span>}
        {copy && <small>{format(copy)}</small>}
      </div>
      <pre
        tabIndex={0}
        aria-label={title}
        role="textbox"
        aria-readonly="true"
        aria-multiline="true"
        data-empty={copy && !text ? '空白文档' : undefined}
        onKeyDown={(event) => {
          if (!event.ctrlKey || event.key.toLowerCase() !== 'a') return
          event.preventDefault()
          getSelection()?.selectAllChildren(event.currentTarget)
        }}
      >
        {copy ? body : error || '正在读取…'}
      </pre>
    </section>
  )
}

function Versions({
  local,
  title,
  result,
}: {
  local: Copy
  title: string
  result: ReturnType<typeof useDisk>
}) {
  const { disk, error, path } = result
  const { changes, grouped } = useMemo(
    () => (disk ? versionDiff(local.text, disk.text) : { changes: [], grouped: false }),
    [local.text, disk],
  )
  const [position, setPosition] = useState(0)
  const count = changes.length
  const index = count ? ((position % count) + count) % count : 0
  const pair = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!disk) return
    const dialog = pair.current!.closest('dialog')!
    const columns = Array.from(pair.current!.querySelectorAll('pre'))
    const previous = [0, 0]
    const align = () => {
      columns.forEach((el, i) => {
        const rect = el.querySelector('mark[aria-current="true"]')?.getClientRects()[0]
        if (rect) {
          const middle = el.scrollTop + rect.top - el.getBoundingClientRect().top + rect.height / 2
          el.style.setProperty('--current-line', middle + 'px')
          el.scrollTop = middle - el.clientHeight / 2
        }
        previous[i] = el.scrollTop
      })
    }
    // Anchor both texts on the selected difference, then follow the user's
    // movement in pixels without echoing programmatic scroll events.
    const follow = (event: Event) => {
      const el = event.currentTarget as HTMLElement
      const i = el === columns[0] ? 0 : 1
      const movement = el.scrollTop - previous[i]
      if (!movement) return
      previous[i] = el.scrollTop
      const other = columns[1 - i]
      other.scrollTop += movement
      previous[1 - i] = other.scrollTop
    }
    const navigate = (event: KeyboardEvent) => {
      if (!count || event.key !== 'F7' || event.ctrlKey || event.altKey || event.metaKey) return
      event.preventDefault()
      setPosition((n) => n + (event.shiftKey ? -1 : 1))
    }
    align()
    const observer = new ResizeObserver(align)
    columns.forEach((el) => {
      observer.observe(el)
      el.addEventListener('scroll', follow)
    })
    dialog.addEventListener('keydown', navigate)
    return () => {
      observer.disconnect()
      columns.forEach((el) => el.removeEventListener('scroll', follow))
      dialog.removeEventListener('keydown', navigate)
    }
  }, [changes, position])
  return (
    <>
      {disk && (
        <div className="versionNav">
          <span role="status">
            {grouped
              ? '已合并显示差异'
              : count > 1
                ? `${index + 1} / ${count} 处差异`
                : count
                  ? '1 处差异'
                  : '正文一致'}
          </span>
          {count > 1 && (
            <>
              <Btn
                label="上一处差异"
                data-tip="上一处差异  Shift+F7"
                aria-keyshortcuts="Shift+F7"
                onClick={() => setPosition(index - 1)}
              >
                <ChevronUp />
              </Btn>
              <Btn
                label="下一处差异"
                data-tip="下一处差异  F7"
                aria-keyshortcuts="F7"
                onClick={() => setPosition(index + 1)}
              >
                <ChevronDown />
              </Btn>
            </>
          )}
        </div>
      )}
      <div className="compare" ref={pair}>
        <Column title={title} copy={local} spans={changes.map((c) => c[0])} index={index} />
        {path && (
          <Column title="磁盘版本" copy={disk} spans={changes.map((c) => c[1])} index={index} error={error} />
        )}
      </div>
    </>
  )
}

export function Compare() {
  const id = ui.compare,
    d = docs[id]
  const result = useDisk(meta(id).path)
  const { disk } = result
  const close = () => {
    ui.compare = ''
    emit()
  }
  return (
    <Modal title="对比版本" close={close} wide>
      <Versions local={d} title="当前修改" result={result} />
      <footer>
        <button onClick={close}>保留编辑</button>
        <button
          disabled={!disk}
          onClick={async () => {
            if (!disk) return
            close()
            if (await ask('使用磁盘版本？', '当前编辑将被替换，可在编辑模式中撤销。')) {
              await adoptDisk(d, disk).catch(warn)
            }
          }}
        >
          采用磁盘版本
        </button>
        <button
          className="primary"
          onClick={async () => {
            if (await save(id, true, true)) close()
          }}
        >
          另存当前修改
        </button>
      </footer>
    </Modal>
  )
}

export function Recovery() {
  const id = ui.recovery[0],
    record = meta(id)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [discard, setDiscard] = useState(false)
  const safe = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    safe.current?.focus()
  }, [discard, preview])
  const result = useDisk(preview ? record.path : '')
  return (
    <Modal
      title="发现未保存的草稿"
      wide={preview}
      onEscape={() => (discard ? setDiscard(false) : setPreview(false))}
    >
      <div className="recoveryFile">
        <strong>{record.name}</strong>
        {ui.recovery.length > 1 && <span>还有 {ui.recovery.length - 1} 篇待处理</span>}
      </div>
      {record.path && (
        <div className="recoveryPath" title={record.path}>
          {record.path}
        </div>
      )}
      {preview ? (
        <Versions local={recoveryDraft(id)} title="恢复草稿" result={result} />
      ) : (
        <p>恢复后可核对内容，磁盘原件会保留。</p>
      )}
      {discard ? (
        <footer>
          <span role="alert">放弃后将删除这份草稿，原件不变。</span>
          <button ref={safe} onClick={() => setDiscard(false)}>
            取消
          </button>
          <button className="danger" onClick={() => recover(id, false)}>
            确认放弃
          </button>
        </footer>
      ) : (
        <footer>
          <button
            className="previewDraft"
            disabled={busy}
            aria-expanded={preview}
            onClick={() => setPreview(!preview)}
          >
            {preview ? '收起预览' : '预览草稿'}
          </button>
          <button className="discardDraft" disabled={busy} onClick={() => setDiscard(true)}>
            放弃草稿
          </button>
          <button
            className="primary"
            ref={safe}
            disabled={busy}
            onClick={() => {
              setBusy(true)
              recover(id, true)
                .catch(warn)
                .finally(() => setBusy(false))
            }}
          >
            {busy ? '正在恢复…' : '恢复编辑'}
          </button>
        </footer>
      )}
    </Modal>
  )
}
