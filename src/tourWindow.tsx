import { Compass, Pause, Play, SkipForward, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { host } from './bridge'
import { emit, files, s, toast, ui } from './store'
import { lessons, type Step } from './tourSteps'
import { markdown } from './model'
import './tour.css'

type Status = { step: Step | 'done'; playing: boolean; progress: number; finished: boolean }
// One local frame per visit. Its globals (including undo stacks, timers and
// selection) live and die together. The outer workspace stays mounted.
export type Practice = {
  plan: Step[]
  theme: string
  shortcuts: typeof s.shortcuts
  version: string
  show: (status: Status) => void
  exit: () => void
  importFiles: (files: File[]) => Promise<number>
  toggle?: () => void
  skip?: () => void
}
export type PracticeFrame = HTMLIFrameElement & { practice?: Practice }

export function TourWindow({ tour }: { tour: NonNullable<typeof ui.tour> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const view = useRef<PracticeFrame>(null)
  const [state, setState] = useState<Status>()
  const [failed, setFailed] = useState(false)
  function exit() {
    if (ui.tour !== tour) return
    ui.tour = null
    emit()
  }
  useLayoutEffect(() => {
    const frame = view.current!,
      box = dialog.current!
    box.showModal()
    const timer = setTimeout(() => setFailed(true), 8000)
    let ready = false
    frame.practice = {
      plan: tour.plan,
      theme: s.prefs.theme,
      shortcuts: structuredClone(s.shortcuts),
      version: ui.version,
      exit,
      show(status) {
        if (!frame.isConnected) return
        if (!ready) {
          ready = true
          clearTimeout(timer)
          setFailed(false)
          if (!tour.replay) host('guided').catch(() => toast('未能记录引导进度，下次启动可能再次显示。'))
          frame.focus()
        }
        setState(status)
      },
      async importFiles(incoming) {
        const paths = (await host<string[]>('drop', {}, incoming)).filter(markdown)
        if (paths.length && frame.isConnected) await files(paths)
        return paths.length
      },
    }
    frame.src = location.href.split('#')[0] + '#practice'
    return () => {
      clearTimeout(timer)
      box.close()
      delete frame.practice
    }
  }, [tour])
  const done = state?.finished
  const title = tour.plan.length < lessons.length ? '新增引导' : '新手引导'
  return (
    <dialog
      ref={dialog}
      className="tourWindow"
      aria-label={title}
      data-step={state?.step}
      onCancel={(e) => {
        e.preventDefault()
        exit()
      }}
    >
      <nav className="tourBar" aria-label="引导控制">
        <Compass size={19} />
        <strong>{title}</strong>
        <span aria-live="polite">
          {failed
            ? '示例加载失败，可退出后从设置中心重试'
            : done
              ? '已完成'
              : lessons.find(({ step }) => step === state?.step)?.title}
        </span>
        <small>练习内容不会写入原件</small>
        <i className="spacer" />
        {!done && state && (
          <>
            <button onClick={() => view.current?.practice?.toggle?.()}>
              {state.playing ? <Pause /> : <Play />}
              {state.playing ? '暂停演示' : '自动演示'}
            </button>
            <button
              onClick={() => {
                view.current?.practice?.skip?.()
                view.current?.contentWindow?.focus()
              }}
            >
              <SkipForward />
              跳过此步
            </button>
          </>
        )}
        <button onClick={exit}>
          {!done && <X />}
          {done ? '完成体验' : '退出引导'}
        </button>
        <i className="tourProgress" style={{ width: (state?.progress ?? 0) * 100 + '%' }} />
      </nav>
      <iframe title="新手引导" ref={view} />
    </dialog>
  )
}
