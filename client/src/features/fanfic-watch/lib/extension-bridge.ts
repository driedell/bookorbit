/** Optional Chrome extension id for externally_connectable wake (Pull / drain). */
export const EXTENSION_ID_STORAGE_KEY = 'bookorbit:chromeExtensionId'

/** Window / postMessage type the extension may send so the page learns its id. */
export const EXTENSION_HELLO_MESSAGE_TYPE = 'BOOKORBIT_EXTENSION_HELLO'

/** Preferred wake after requestPull (extension 0.3.23+): book-scoped quiet Pull. */
export const FANFIC_PULL_UPDATE = 'FANFIC_PULL_UPDATE' as const

/** Fallback wake: drain pending pulls (optional bookId scopes the queue). */
export const FANFIC_DRAIN_PENDING_PULLS = 'FANFIC_DRAIN_PENDING_PULLS' as const

/** Hybrid Scan FanFics: wake extension to own light-meta for a library (or all watches). */
export const FANFIC_SCAN = 'FANFIC_SCAN' as const

/** Details Scan Fanfic: wake extension light-meta for one book. */
export const FANFIC_CHECK_NOW = 'FANFIC_CHECK_NOW' as const

export type FanficPullUpdateMessage = {
  type: typeof FANFIC_PULL_UPDATE
  bookId: number
  linkUrl?: string
  libraryId?: number
}

export type FanficDrainPendingPullsMessage = {
  type: typeof FANFIC_DRAIN_PENDING_PULLS
  bookId?: number
}

export type FanficScanMessage = {
  type: typeof FANFIC_SCAN
  libraryId?: number
}

export type FanficCheckNowMessage = {
  type: typeof FANFIC_CHECK_NOW
  bookId: number
}

export type WakeExtensionPullOptions = {
  bookId: number
  linkUrl?: string | null
  libraryId?: number | null
}

export type WakeExtensionScanOptions = {
  libraryId?: number | null
}

export type WakeExtensionCheckNowOptions = {
  bookId: number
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

function normalizePositiveInt(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.trunc(value)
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

function sendExternalMessage(message: FanficPullUpdateMessage | FanficDrainPendingPullsMessage | FanficScanMessage | FanficCheckNowMessage): boolean {
  ensureExtensionHelloListener()
  const extensionId = getChromeExtensionId()
  const runtime = chromeRuntime()
  if (!extensionId || !runtime) return false

  try {
    runtime.sendMessage(extensionId, message, () => {
      void runtime.lastError
    })
    return true
  } catch {
    // Extension missing or origin not externally_connectable
    return false
  }
}

/**
 * Prefer book-scoped `FANFIC_PULL_UPDATE` (extension 0.3.23+).
 * Fall back to `FANFIC_DRAIN_PENDING_PULLS` with the same bookId when the primary send cannot start.
 * Fire-and-forget: do not await Pull completion. Failures are silent — server queue + alarm remain.
 */
export function wakeExtensionPullUpdate(opts: WakeExtensionPullOptions): void {
  const bookId = normalizePositiveInt(opts.bookId)
  if (bookId == null) return

  const pullMessage: FanficPullUpdateMessage = { type: FANFIC_PULL_UPDATE, bookId }
  const linkUrl = typeof opts.linkUrl === 'string' ? opts.linkUrl.trim() : ''
  if (linkUrl) pullMessage.linkUrl = linkUrl
  const libraryId = normalizePositiveInt(opts.libraryId ?? undefined)
  if (libraryId != null) pullMessage.libraryId = libraryId

  if (sendExternalMessage(pullMessage)) return

  sendExternalMessage({ type: FANFIC_DRAIN_PENDING_PULLS, bookId })
}

/**
 * Ask the extension to drain pending pulls immediately (avoids waiting up to ~1m for the alarm).
 * Prefer `wakeExtensionPullUpdate` after a Pull click; this remains for explicit drain wakes.
 */
export function wakeExtensionPendingPullDrain(bookId?: number): void {
  const message: FanficDrainPendingPullsMessage = { type: FANFIC_DRAIN_PENDING_PULLS }
  const normalized = normalizePositiveInt(bookId)
  if (normalized != null) message.bookId = normalized
  sendExternalMessage(message)
}

/**
 * Wake the hybrid extension to run library Scan light-meta (cookies → report-update).
 * Returns false when no extension id / runtime is available (needs browser assist).
 */
export function wakeExtensionScan(opts: WakeExtensionScanOptions = {}): boolean {
  const message: FanficScanMessage = { type: FANFIC_SCAN }
  const libraryId = normalizePositiveInt(opts.libraryId ?? undefined)
  if (libraryId != null) message.libraryId = libraryId
  return sendExternalMessage(message)
}

/**
 * Wake the hybrid extension to light-check one watched book (Details Scan Fanfic).
 * Returns false when no extension id / runtime is available.
 */
export function wakeExtensionCheckNow(opts: WakeExtensionCheckNowOptions): boolean {
  const bookId = normalizePositiveInt(opts.bookId)
  if (bookId == null) return false
  return sendExternalMessage({ type: FANFIC_CHECK_NOW, bookId })
}
