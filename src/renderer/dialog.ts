// Small modal dialog helper in plain DOM (the app's own dialogs; Univer's UI is React and stays out of this).
// The overlay lives on document.body, outside Univer's containers, so Univer's keyboard shortcuts ignore it.
type Child = Node | string | null | undefined | false

/** Tiny element builder: h('div', { class: 'x' }, 'text', childNode). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (k === 'class') e.className = String(v)
    else if (v === true) e.setAttribute(k, '')
    else e.setAttribute(k, String(v))
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c)
  return e
}

export interface CheckboxHandle {
  root: HTMLLabelElement
  input: HTMLInputElement
}

/** A labelled checkbox. `name` is used by tests to find it (data-name). */
export function checkbox(name: string, label: string, checked: boolean, onChange?: () => void): CheckboxHandle {
  const input = h('input', { type: 'checkbox', 'data-name': name })
  input.checked = checked
  if (onChange) input.addEventListener('change', onChange)
  const root = h('label', { class: 'dlg-check' }, input, h('span', {}, label))
  return { root, input }
}

/** A labelled row: the label on the left, the inputs (a field, a drop-down, or both) on the right. */
export function field(label: string, inputs: HTMLElement[], wide = false): HTMLLabelElement {
  return h('label', { class: wide ? 'dlg-field dlg-field-wide' : 'dlg-field' }, h('span', { class: 'dlg-field-label' }, label), ...inputs)
}

export interface DialogOptions {
  title: string
  body: HTMLElement
  primaryLabel: string
  /** Return false to keep the dialog open (for example after showing an error inside it). */
  onPrimary: () => void | boolean | Promise<void | boolean>
  cancelLabel?: string
  wide?: boolean
  onClose?: () => void
}

export interface Dialog {
  root: HTMLElement
  primary: HTMLButtonElement
  setPrimaryLabel(label: string): void
  close(): void
}

let current: Dialog | null = null

export function openDialog(o: DialogOptions): Dialog {
  current?.close()
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null

  const overlay = h('div', { class: 'dlg-overlay' })
  const box = h('div', { class: o.wide ? 'dlg dlg-wide' : 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title })
  const cancel = h('button', { class: 'as-btn', type: 'button', 'data-name': 'cancel' }, o.cancelLabel ?? 'Cancel')
  const primary = h('button', { class: 'as-btn as-primary', type: 'button', 'data-name': 'primary' }, o.primaryLabel)
  box.append(h('div', { class: 'dlg-title' }, o.title), h('div', { class: 'dlg-body' }, o.body), h('div', { class: 'dlg-footer' }, cancel, primary))
  overlay.append(box)

  let closed = false
  const dialog: Dialog = {
    root: overlay,
    primary,
    setPrimaryLabel: (label) => { primary.textContent = label },
    close: () => {
      if (closed) return
      closed = true
      overlay.remove()
      if (current === dialog) current = null
      o.onClose?.()
      previous?.focus?.()
    },
  }

  let running = false
  primary.addEventListener('click', () => {
    if (running) return
    running = true
    Promise.resolve(o.onPrimary())
      .then((keepOpen) => { if (keepOpen !== false) dialog.close() })
      .catch((e) => { console.error(e) })
      .finally(() => { running = false })
  })
  cancel.addEventListener('click', () => dialog.close())
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      dialog.close()
    } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault()
      primary.click()
    } else if (e.key === 'Tab') {
      // keep focus inside the dialog
      const items = [...box.querySelectorAll<HTMLElement>('input, select, textarea, button')].filter((x) => !x.hasAttribute('disabled'))
      if (items.length) {
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
  })
  for (const type of ['keyup', 'keypress', 'paste', 'copy', 'cut']) overlay.addEventListener(type, (e) => e.stopPropagation())

  document.body.append(overlay)
  current = dialog
  const first = box.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea') ?? primary
  first.focus()
  return dialog
}

export function closeDialog(): void {
  current?.close()
}

/** A floating one-line offer with a button (used for "That looks like comma-separated data. [Split into columns]"). */
let hintEl: HTMLDivElement | null = null
let hintTimer: ReturnType<typeof setTimeout> | undefined
export function showHint(text: string, buttonLabel: string, onClick: () => void, ms = 15000): void {
  hideHint()
  const bar = h('div', { id: 'hint', role: 'status' })
  const action = h('button', { class: 'as-btn as-primary', type: 'button', 'data-name': 'hint-action' }, buttonLabel)
  const close = h('button', { class: 'hint-close', type: 'button', 'aria-label': 'Dismiss' }, '\u00D7')
  action.addEventListener('click', () => { hideHint(); onClick() })
  close.addEventListener('click', () => hideHint())
  bar.append(h('span', {}, text), action, close)
  document.body.append(bar)
  hintEl = bar
  hintTimer = setTimeout(hideHint, ms)
}

export function hideHint(): void {
  clearTimeout(hintTimer)
  hintEl?.remove()
  hintEl = null
}

// ---------------------------------------------------------------------------------------------------------
// A small pop-up menu under a ribbon button (used by "Clean up"; Univer's own dropdowns cannot run commands that
// were registered through its facade, and this one is also easy to drive in tests).
export interface PopItem {
  label: string
  hint?: string
  onClick: () => void
}

let popEl: HTMLDivElement | null = null
let popCleanup: (() => void) | null = null

export function hidePopMenu(): void {
  popCleanup?.()
  popCleanup = null
  popEl?.remove()
  popEl = null
}

export function showPopMenu(anchor: DOMRect | null, items: PopItem[]): void {
  hidePopMenu()
  const menu = h('div', { class: 'popmenu', role: 'menu' })
  const buttons = items.map((item) => {
    const b = h('button', { class: 'popmenu-item', type: 'button', role: 'menuitem', 'data-name': 'pop-item' },
      h('span', { class: 'popmenu-label' }, item.label), item.hint ? h('span', { class: 'popmenu-hint' }, item.hint) : null)
    b.addEventListener('click', () => { hidePopMenu(); item.onClick() })
    menu.append(b)
    return b
  })
  menu.style.left = `${Math.max(8, Math.round(anchor?.left ?? 120))}px`
  menu.style.top = `${Math.round((anchor?.bottom ?? 80) + 2)}px`
  document.body.append(menu)
  popEl = menu

  const onDown = (e: Event): void => { if (!menu.contains(e.target as Node)) hidePopMenu() }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hidePopMenu(); return }
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length].focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length].focus() }
  }
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', hidePopMenu)
  popCleanup = () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', hidePopMenu)
  }
  buttons[0]?.focus()
}
