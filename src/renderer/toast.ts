// The small message box at the bottom left ("Saved x", "Opened y", errors). Shared by the document, the data tools
// and anything else that needs to tell the user something without a dialog.
export type ToastKind = 'ok' | 'err' | 'warn'

const toast = document.createElement('div')
toast.id = 'toast'
toast.setAttribute('role', 'status')
document.body.append(toast)
let timer: ReturnType<typeof setTimeout> | undefined

export function say(text: string, kind: ToastKind = 'ok'): void {
  toast.textContent = text
  toast.className = `show ${kind}`
  clearTimeout(timer)
  timer = setTimeout(() => { toast.className = '' }, kind !== 'ok' ? 12000 : text.length > 110 ? 9000 : 4500)
}
