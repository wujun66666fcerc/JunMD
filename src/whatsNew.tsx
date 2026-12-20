import { ArrowRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { host } from './bridge'
import { Modal } from './common'
import { categories, releaseDelta } from './releases'
import { emit, toast, ui } from './store'
import './whatsNew.css'

function close() {
  ui.previousVersion = null
  emit()
}

export function WhatsNew({ previous }: { previous: string }) {
  const [changes] = useState(() => releaseDelta(previous, ui.version))
  const done = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    // Only consume the announcement after the workspace and any recovery
    // dialogs are ready, even if the window closes without acknowledgement.
    host('used').catch(() => toast('未能保存使用版本，下次启动可能再次显示更新内容。'))
    if (!changes.length) return close()
    done.current?.focus({ preventScroll: true })
  }, [changes])
  if (!changes.length) return null
  return (
    <Modal
      title="JunMD 已更新"
      close={close}
      heading={
        <div className="releaseTitle">
          <img src="mark.png" alt="" />
          <div>
            <strong>JunMD 已更新</strong>
            <div className="releaseVersions">
              {previous}
              <ArrowRight aria-label="升级至" />
              <b>{ui.version}</b>
            </div>
          </div>
        </div>
      }
    >
      <div className="releaseBody" role="region" aria-label="更新内容" tabIndex={0}>
        {changes.map(([version, items]) => (
          <section className="releaseRow" key={version} aria-label={version}>
            <h2>{version}</h2>
            {categories.map((category) => {
              const lines = items[category]
              return lines?.length ? (
                <div key={category} data-category={category}>
                  <h3>{category}</h3>
                  <ul>
                    {lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null
            })}
          </section>
        ))}
      </div>
      <footer>
        <button className="primary" ref={done} onClick={close}>
          知道了
        </button>
      </footer>
    </Modal>
  )
}
