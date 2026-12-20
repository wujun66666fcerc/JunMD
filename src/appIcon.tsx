import { ImagePlus, Minus, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { host } from './bridge'
import { Btn, Modal, trackPointer } from './common'
import { toast, ui } from './store'
import './appIcon.css'

type Crop = { x: number; y: number; zoom: number }
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

function CropIcon({
  image,
  cancel,
  save,
  busy,
  error,
}: {
  image: ImageBitmap
  cancel: () => void
  save: (png: string) => void
  busy: boolean
  error: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const initial = { x: image.width / 2, y: image.height / 2, zoom: 100 }
  const [crop, set] = useState<Crop>(initial)
  const min = Math.min(image.width, image.height)
  const size = (min * 100) / crop.zoom

  // Center and side length are source pixels. Window size and DPI can change
  // independently without moving the selected part of the image.
  function bounded(x: number, y: number, zoom: number) {
    const radius = (min * 50) / zoom
    return { x: clamp(x, radius, image.width - radius), y: clamp(y, radius, image.height - radius), zoom }
  }
  function zoomTo(zoom: number) {
    set((c) => bounded(c.x, c.y, clamp(zoom, 100, 500)))
  }
  useLayoutEffect(() => {
    const surface = canvas.current!
    const g = surface.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.clearRect(0, 0, 256, 256)
    g.drawImage(image, crop.x - size / 2, crop.y - size / 2, size, size, 0, 0, 256, 256)
    preview.current!.querySelectorAll('canvas').forEach((small) => {
      const context = small.getContext('2d')!
      context.imageSmoothingQuality = 'high'
      context.clearRect(0, 0, small.width, small.height)
      context.drawImage(surface, 0, 0, small.width, small.height)
    })
  }, [image, crop, size])
  useEffect(() => {
    const surface = canvas.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      if (!e.deltaY || busy) return
      const rect = surface.getBoundingClientRect()
      set((c) => {
        const zoom = clamp(c.zoom - Math.sign(e.deltaY) * 10, 100, 500)
        const delta = min * 100 * (1 / c.zoom - 1 / zoom)
        return bounded(
          c.x + ((e.clientX - rect.left) / rect.width - 0.5) * delta,
          c.y + ((e.clientY - rect.top) / rect.height - 0.5) * delta,
          zoom,
        )
      })
    }
    surface.addEventListener('wheel', wheel, { passive: false })
    return () => surface.removeEventListener('wheel', wheel)
  }, [image, busy])
  return (
    <Modal title="裁剪应用图标" close={busy ? undefined : cancel}>
      <div className="iconCrop">
        <div className="cropLayout">
          <div className="cropFrame">
            <canvas
              width={256}
              height={256}
              ref={canvas}
              tabIndex={0}
              aria-label="拖动图片或用方向键调整位置"
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary || busy) return
                e.currentTarget.focus({ preventScroll: true })
                const ratio = size / e.currentTarget.getBoundingClientRect().width
                const move = (dx: number, dy: number) =>
                  set(bounded(crop.x - dx * ratio, crop.y - dy * ratio, crop.zoom))
                const { clientX, clientY } = e
                trackPointer(
                  e,
                  (_x, _y, dx, dy) => move(dx, dy),
                  (ev) => (ev ? move(ev.clientX - clientX, ev.clientY - clientY) : set(crop)),
                )
              }}
              onKeyDown={(e) => {
                const step = size / (e.shiftKey ? 20 : 256)
                const offsets: Record<string, number[]> = {
                  ArrowLeft: [step, 0],
                  ArrowRight: [-step, 0],
                  ArrowUp: [0, step],
                  ArrowDown: [0, -step],
                }
                const d = offsets[e.key]
                if (!d || busy) return
                e.preventDefault()
                set(bounded(crop.x + d[0], crop.y + d[1], crop.zoom))
              }}
            />
          </div>
          <div className="iconSample" ref={preview}>
            <strong>图标预览</strong>
            {[64, 32, 16].map((n) => (
              <div key={n}>
                <canvas width={n} height={n} />
                <span>
                  {n} × {n}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="cropTools">
          <Btn label="缩小" disabled={busy || crop.zoom <= 100} onClick={() => zoomTo(crop.zoom - 10)}>
            <Minus />
          </Btn>
          <input
            type="range"
            aria-label="图标缩放"
            min={100}
            max={500}
            value={crop.zoom}
            disabled={busy}
            onChange={(e) => zoomTo(+e.target.value)}
          />
          <Btn label="放大" disabled={busy || crop.zoom >= 500} onClick={() => zoomTo(crop.zoom + 10)}>
            <Plus />
          </Btn>
          <output>{crop.zoom}%</output>
          <Btn label="重置裁剪" disabled={busy} onClick={() => set(initial)}>
            <RotateCcw />
          </Btn>
        </div>
        <small>拖动图片调整位置，滚轮缩放，方向键微调。</small>
        {error && <div role="alert">{error}</div>}
        <footer>
          <button disabled={busy} onClick={cancel}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => save(canvas.current!.toDataURL('image/png'))}
          >
            应用图标
          </button>
        </footer>
      </div>
    </Modal>
  )
}

export function AppIconSetting() {
  const picker = useRef<HTMLInputElement>(null)
  const [image, setImage] = useState<ImageBitmap>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
      image?.close()
    },
    [image],
  )
  async function select(file?: File) {
    if (!file || busy) return
    const id = ++request.current
    setError('')
    try {
      if (!/\.(png|jpe?g|webp|gif|bmp|ico)$/i.test(file.name)) throw Error()
      const bitmap = await createImageBitmap(file)
      if (id !== request.current) bitmap.close()
      else setImage(bitmap)
    } catch {
      if (id === request.current) setError('图片无法读取，请选择 PNG、JPG、WebP、GIF、BMP 或 ICO 图片。')
    }
  }
  function cancel() {
    setImage(undefined)
    setError('')
  }
  async function save(png?: string) {
    setBusy(true)
    setError('')
    try {
      const result = await host<{ appIcon: string | null; shortcuts: boolean }>('setAppIcon', {
        png,
        reset: !png,
      })
      ui.appIcon = result.appIcon || ''
      ui.iconUnreadable = false
      cancel()
      toast(
        result.shortcuts ? (png ? '已更新应用图标' : '已恢复默认图标') : '已保存图标，部分快捷方式未能更新',
      )
    } catch {
      setError('无法保存图标，请检查个人数据目录的写入权限后重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="appIcon"
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!image) void select(e.dataTransfer.files[0])
      }}
    >
      <div className="iconRow">
        <img src={ui.appIcon || 'mark.png'} alt="当前应用图标" draggable={false} />
        <div>
          <strong>应用图标</strong>
          <small>
            {ui.iconUnreadable ? '图标无法读取，请重新选图或恢复默认。' : '可拖入图片，软件更新后保留。'}
          </small>
        </div>
        <input
          ref={picker}
          hidden
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.gif,.bmp,.ico"
          onChange={(e) => {
            void select(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {(ui.appIcon || ui.iconUnreadable) && (
          <button aria-label="恢复默认图标" disabled={busy} onClick={() => save()}>
            恢复默认
          </button>
        )}
        <button disabled={busy} onClick={() => picker.current?.click()}>
          <ImagePlus />
          {ui.appIcon ? '更换图片' : '选择图片'}
        </button>
      </div>
      {!image && error && <div role="alert">{error}</div>}
      {image &&
        createPortal(
          <CropIcon image={image} busy={busy} error={error} cancel={cancel} save={save} />,
          document.body,
        )}
    </div>
  )
}
