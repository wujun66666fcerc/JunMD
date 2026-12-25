import { useState } from 'react'
import { SlidersHorizontal, Keyboard, Cloud, Info } from 'lucide-react'
import { cloud } from './cloud'
import { CloudSettings } from './cloudSettings'
import { Modal } from './common'
import { GeneralSettings, Updates } from './panels'
import { ShortcutSettings } from './shortcutSettings'
import { s, ui, emit } from './store'
import type { Overrides } from './shortcuts'
import { tourPlan } from './tourSteps'

const pages = [
  ['常规', SlidersHorizontal],
  ['快捷键', Keyboard],
  ['云端同步', Cloud],
  ['关于与更新', Info],
] as const

export function SettingsCenter() {
  const [page, setPage] = useState(cloud.open ? 2 : 0)
  const [draft, setDraft] = useState<Overrides>({ ...s.shortcuts })
  const [feed, setFeed] = useState(s.feed || '')
  const dirty = JSON.stringify(draft) !== JSON.stringify(s.shortcuts || {})
  function close() {
    ui.settings = false
    emit()
  }
  function navigate(e: React.KeyboardEvent) {
    const target = e.target as HTMLButtonElement
    const keys: Record<string, number> = {
      ArrowLeft: (page + pages.length - 1) % pages.length,
      ArrowRight: (page + 1) % pages.length,
      Home: 0,
      End: pages.length - 1,
    }
    const next = keys[e.key]
    if (next === undefined) return
    e.preventDefault()
    setPage(next)
    target.parentElement?.querySelectorAll('button')[next].focus()
  }
  return (
    <Modal title="设置中心" close={close} wide>
      <div role="tablist" className="settingsTabs" aria-label="设置分类" onKeyDown={navigate}>
        {pages.map(([name, Icon], index) => (
          <button
            key={name}
            id={'settings-' + index}
            role="tab"
            aria-selected={page === index}
            aria-controls="settingsPanel"
            tabIndex={page === index ? 0 : -1}
            onClick={() => setPage(index)}
          >
            <Icon size={16} aria-hidden="true" />
            {name}
            {((index === 1 && dirty) ||
              (index === 2 && (cloud.error || cloud.conflicts.length > 0 || cloud.missing.length > 0)) ||
              (index === 3 && (ui.update || feed.trim() !== (s.feed || '')))) && <i aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div id="settingsPanel" role="tabpanel" aria-labelledby={'settings-' + page}>
        {page === 0 && (
          <>
            <div className="writingPreference replayTour">
              <div>
                <strong>新手引导</strong>
                <small>用示例文档从头练习，随时可以退出。</small>
              </div>
              <button
                className="soft"
                onClick={() => {
                  ui.tour = { plan: tourPlan('', ui.version), replay: true }
                  close()
                }}
              >
                重新体验新手引导
              </button>
            </div>
            <GeneralSettings />
          </>
        )}
        {page === 1 && <ShortcutSettings draft={draft} setDraft={setDraft} close={close} />}
        {page === 2 && <CloudSettings />}
        {page === 3 && <Updates feed={feed} setFeed={setFeed} />}
      </div>
    </Modal>
  )
}
