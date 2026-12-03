/** Optional Chrome extension id for externally_connectable wake (Pull / drain). */
export const EXTENSION_ID_STORAGE_KEY = 'bookorbit:chromeExtensionId'

/** Window / postMessage type the extension may send so the page learns its id. */
export const EXTENSION_HELLO_MESSAGE_TYPE = 'BOOKORBIT_EXTENSION_HELLO'

/** External wake: drain pending pulls (optional bookId scopes when the extension supports it). */
export const FANFIC_DRAIN_PENDING_PULLS = 'FANFIC_DRAIN_PENDING_PULLS' as const

export type FanficDrainPendingPullsMessage = {
  type: typeof FANFIC_DRAIN_PENDING_PULLS
  bookId?: number
}

type ChromeRuntime = {
  sendMessage: (extensionId: string, message: unknown, responseCallback?: (response: unknown) => void) => void
  lastError?: { message?: string }
}

let helloListenerInstalled = false

function chromeRuntime(): ChromeRuntime | null {
  const chromeApi = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome
  return chromeApi?.runtime ?? null
}

export function getChromeExtensionId(): string | null {
  const fromEnv = import.meta.env.VITE_BOOKORBIT_EXTENSION_ID
  if (typeof fromEnv === 'string' && fromEnv.trim()) return fromEnv.trim()
  try {
    const stored = localStorage.getItem(EXTENSION_ID_STORAGE_KEY)
    if (stored?.trim()) return stored.trim()
  } catch {
    // private mode
  }
  return null
}

/** Persist extension id for wake messages (also used when the extension posts a hello). */
export function setChromeExtensionId(extensionId: string): void {
  const trimmed = extensionId.trim()
  if (!trimmed) return
  try {
    localStorage.setItem(EXTENSION_ID_STORAGE_KEY, trimmed)
  } catch {
    // private mode
  }
}

/**
 * Listen for `{ type: BOOKORBIT_EXTENSION_HELLO, extensionId }` from the extension
 * (content script / injected page script). Idempotent.
 */
export function ensureExtensionHelloListener(): void {
  if (helloListenerInstalled || typeof window === 'undefined') return
  helloListenerInstalled = true
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return
    const data = event.data
    if (!data || typeof data !== 'object') return
    const type = (data as { type?: unknown }).type
    const extensionId = (data as { extensionId?: unknown }).extensionId
    if (type !== EXTENSION_HELLO_MESSAGE_TYPE) return
    if (typeof extensionId !== 'string' || !extensionId.trim()) return
    setChromeExtensionId(extensionId)
  })
}

/**
 * Ask the extension to drain pending pulls immediately (avoids waiting up to ~1m for the alarm).
 * Pass `bookId` when waking from a specific Pull click; current extensions ignore unknown fields
 * and drain the full queue (includes that book). No-op when the extension id is unknown or
 * chrome.runtime is unavailable. Failures are silent: server queue + background drain remain.
 */
export function wakeExtensionPendingPullDrain(bookId?: number): void {
  ensureExtensionHelloListener()
  const extensionId = getChromeExtensionId()
  const runtime = chromeRuntime()
  if (!extensionId || !runtime) return

  const message: FanficDrainPendingPullsMessage = { type: FANFIC_DRAIN_PENDING_PULLS }
  if (typeof bookId === 'number' && Number.isFinite(bookId) && bookId > 0) {
    message.bookId = Math.trunc(bookId)
  }

  try {
    runtime.sendMessage(extensionId, message, () => {
      void runtime.lastError
    })
  } catch {
    // Extension missing or origin not externally_connectable
  }
}
