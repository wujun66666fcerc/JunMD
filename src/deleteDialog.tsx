import { useEffect, useState } from 'react'
import { host } from './bridge'
import { removedLocally, cloud, sync } from './cloud'
import { Modal } from './common'
import { type Asset, base, docKind } from './model'
import {
  dirty,
  docs,
  emit,
  forget,
  inserting,
  meta,
  persist,
  s,
  toast,
  treeBusy,
  ui,
  warn,
} from './store'

type Candidate = Asset & { id: string; checked: boolean }

export function DeleteDialog() {
  const ids = ui.deleting
  const [pics, setPics] = useState<Candidate[]>([]),
    [hashes, setHashes] = useState<Record<string, string>>({}),
    [withPics, setWith] = useState(false),
    [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState<{ id: string; reason: string; path: string; pic?: Candidate }[]>([])
  const all = () =>
    Object.values(s.records)
      .map((m) => m.path)
      .filter(Boolean)
  const close = () => {
    ui.deleting = []
    emit()
  }
  useEffect(() => {
    ;(async () => {
      const candidates: Candidate[] = [],
        hash: Record<string, string> = {}
      for (const id of ids) {
        const m = meta(id)
        try {
          const disk = await host('read', { path: m.path })
          hash[id] = disk.hash
          if (docKind(m.path) === 'md')
            for (const a of m.assets)
              if (
                disk.text.includes(base(a.path)) &&
                !Object.values(docs).some(
                  (d) => !ids.includes(d.id) && dirty(d) && d.text.includes(base(a.path)),
                ) &&
                (await host('exclusive', { ...a, all: all(), remove: ids.map((i) => meta(i).path) }))
              )
                candidates.push({ ...a, id, checked: true })
        } catch {}
      }
      setHashes(hash)
      setPics(candidates)
      setBusy(false)
    })()
  }, [])
  async function execute(trash = false) {
    if (treeBusy()) return
    setBusy(true)
    const errors: typeof failed = [],
      gone: string[] = []
    const todo = failed.length
      ? failed
      : ids.map((id) => ({ id, path: meta(id).path, reason: '', pic: undefined as Candidate | undefined }))
    for (const { id, path, pic } of todo) {
      try {
        if (pic) {
          await host('delete', { ...pic, all: all() })
          continue
        }
        if (inserting(docs[id])) throw Error('正在插入内容或保存图片，请稍后再删除')
        if (dirty(docs[id]) || docs[id]?.busy) throw Error('请先保存尚未写入的内容')
        if (trash) await host('trash', { path })
        else await host('delete', { path, hash: hashes[id] })
        removedLocally(meta(id))
        gone.push(id)
      } catch (e) {
        errors.push({ id, path, pic, reason: String(e) })
      }
    }
    ui.previous = null
    const released = gone.some((id) => meta(id)?.cloud)
    forget(gone)
    if (released) {
      await persist().catch(warn)
      if (cloud.user && !s.cloudPaused && !cloud.busy) void sync(undefined, { automatic: true })
    }
    if (withPics && !trash)
      for (const pic of pics.filter((x) => x.checked && gone.includes(x.id))) {
        try {
          await host('delete', { ...pic, all: all() })
        } catch (e) {
          errors.push({ id: pic.id, path: pic.path, pic, reason: String(e) })
        }
      }
    if (!errors.length) {
      ui.selecting = false
      close()
      toast(trash ? '已移至回收站' : '本机文件已删除')
    } else {
      setFailed(errors)
      setBusy(false)
    }
  }
  const valid = ids.filter((id) => meta(id))
  return (
    <Modal
      title={failed.length ? '以下项目未处理' : '永久删除 ' + ids.length + ' 份本机文件？'}
      close={() => {
        if (!busy) close()
      }}
    >
      {failed.length ? (
        failed.map((x) => (
          <p key={x.path}>
            {x.path}
            <br />
            {x.reason}
          </p>
        ))
      ) : (
        <>
          <p className="error">以下文件和本机笔记将永久删除，不进入回收站。</p>
          {valid.some((id) => meta(id).imported) && <p>使用应用内副本的文档只删除副本，原文件不受影响。</p>}
          {valid.some((id) => meta(id).cloud) && (
            <p>其他设备的文件不受影响。最后一台设备删除后，云端保留 7 天。</p>
          )}
          <div className="explain">
            {valid.map((id) => (
              <p key={id}>
                {meta(id).path}　·　{meta(id).notes.length} 条笔记
              </p>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={withPics}
              disabled={busy || !pics.length}
              onChange={(e) => setWith(e.target.checked)}
            />{' '}
            同时删除关联图片（{pics.length} 张）
          </label>
          <div className="explain">
            {pics.map((a) => (
              <label key={a.path}>
                <input
                  type="checkbox"
                  checked={a.checked}
                  disabled={!withPics}
                  onChange={(e) => {
                    a.checked = e.target.checked
                    setPics([...pics])
                  }}
                />
                {a.path}
              </label>
            ))}
          </div>
        </>
      )}
      <footer>
        <button onClick={close} disabled={busy}>
          取消
        </button>
        {!failed.length && (
          <button disabled={busy} onClick={() => void execute(true)}>
            移至回收站
          </button>
        )}
        <button className="danger" disabled={busy} onClick={() => void execute(false)}>
          {busy ? '正在核对…' : failed.length ? '重试' : '永久删除'}
        </button>
      </footer>
    </Modal>
  )
}
