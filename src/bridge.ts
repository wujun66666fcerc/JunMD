interface Host {
  postMessage(data: unknown): void
  postMessageWithAdditionalObjects(data: unknown, files: File[]): void
  addEventListener(k: string, cb: (e: MessageEvent) => void): void
}
// The practice frame has its own store and only an in-memory host. Never
// forward unhandled operations (including save, delete or copy) to Windows.
export const practicing = window !== window.top
const native = practicing ? null : (window as unknown as { chrome: { webview: Host } }).chrome.webview
let practice: (op: string, args: object) => Promise<any>
export function connectPractice(handler: typeof practice) {
  practice = handler
}
let seq = 0
const waiting = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>()
export const messages = new EventTarget()
native?.addEventListener('message', ({ data }) => {
  if (data.action) {
    messages.dispatchEvent(new CustomEvent(data.action, { detail: data.data }))
    return
  }
  const p = waiting.get(data.id)
  waiting.delete(data.id)
  if (data.error) p?.reject(Object.assign(new Error(data.error), { backup: data.backup }))
  else p?.resolve(data.result)
})
export function host<T = any>(op: string, args: object = {}, files?: File[]): Promise<T> {
  if (!native) return practice(op, args)
  return new Promise((resolve, reject) => {
    // Payloads may also contain a document id. RPC correlation always takes precedence.
    const id = ++seq
    waiting.set(id, { resolve, reject })
    if (files) native.postMessageWithAdditionalObjects({ ...args, id, op }, files)
    else native.postMessage({ ...args, id, op })
  })
}
export const dropped = (e: DataTransfer) => host<string[]>('drop', {}, [...e.files])
export const choose = (many = true, any = false, path = '', kind?: 'md' | 'pdf' | 'html') =>
  host<string[]>('choose', { many, any, path, ...(kind ? { kind } : {}) })
// Preserve native undo, selection and clipboard formats. The host command is
// asynchronous, so a last-moment focus change must not redirect the paste.
export async function pasteInto(target: HTMLElement | null) {
  if (!target || target !== document.activeElement || !document.hasFocus()) return
  const guard = (e: ClipboardEvent) => {
    // In a contenteditable paragraph the event can target an inline span.
    if (
      document.hasFocus() &&
      document.activeElement === target &&
      e.target instanceof Node &&
      target.contains(e.target)
    )
      return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  window.addEventListener('paste', guard, true)
  try {
    await host('paste')
  } finally {
    window.removeEventListener('paste', guard, true)
  }
}
export const copyText = (text: string) => host('copy', { text })
