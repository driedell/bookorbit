/** Optional Chrome extension id for externally_connectable wake (Pull / drain). */
export const EXTENSION_ID_STORAGE_KEY = 'bookorbit:chromeExtensionId'

/** Window / postMessage type the extension may send so the page learns its id. */
export const EXTENSION_HELLO_MESSAGE_TYPE = 'BOOKORBIT_EXTENSION_HELLO'

/** Preferred wake after requestPull (extension 0.3.23+): book-scoped quiet Pull. */
export const FANFIC_PULL_UPDATE = 'FANFIC_PULL_UPDATE' as const

/** Fallback wake: drain pending pulls (optional bookId scopes the queue). */
export const FANFIC_DRAIN_PENDING_PULLS = 'FANFIC_DRAIN_PENDING_PULLS' as const

/** After legacy Nest-first Scan: ask extension to fetch AO3 HTML Nest could not reach. */
export const FANFIC_ASSIST_LIGHT_META = 'FANFIC_ASSIST_LIGHT_META' as const

/** Hybrid Scan FanFics: wake extension to own light-meta for a library (or all watches). */
export const FANFIC_SCAN = 'FANFIC_SCAN' as const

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

export type FanficAssistLightMetaItem = {
  bookId: number
  sourceUrl: string
  site: 'ao3'
}

export type FanficAssistLightMetaMessage = {
  type: typeof FANFIC_ASSIST_LIGHT_META
  libraryId?: number
  items: FanficAssistLightMetaItem[]
}

export type FanficScanMessage = {
  type: typeof FANFIC_SCAN
  libraryId?: number
}

export type WakeExtensionPullOptions = {
  bookId: number
  linkUrl?: string | null
  libraryId?: number | null
}

export type WakeExtensionAssistLightMetaOptions = {
  libraryId?: number | null
  items: FanficAssistLightMetaItem[]
}

export type WakeExtensionScanOptions = {
  libraryId?: number | null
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

function sendExternalMessage(
  message: FanficPullUpdateMessage | FanficDrainPendingPullsMessage | FanficAssistLightMetaMessage | FanficScanMessage,
): boolean {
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
 * After Scan FanFics completes with AO3 assistNeeded, ask the extension to fetch
 * navigate/work HTML with browser cookies and POST assisted-light-meta to Nest.
 * Fire-and-forget; badge refresh happens when Nest report-update lands.
 * Hybrid Scan prefers `wakeExtensionScan` instead.
 */
export function wakeExtensionAssistLightMeta(opts: WakeExtensionAssistLightMetaOptions): boolean {
  const items = (opts.items ?? [])
    .map((item) => {
      const bookId = normalizePositiveInt(item.bookId)
      const sourceUrl = typeof item.sourceUrl === 'string' ? item.sourceUrl.trim() : ''
      if (bookId == null || !sourceUrl || item.site !== 'ao3') return null
      return { bookId, sourceUrl, site: 'ao3' as const }
    })
    .filter((item): item is FanficAssistLightMetaItem => item != null)
  if (items.length === 0) return false

  const message: FanficAssistLightMetaMessage = { type: FANFIC_ASSIST_LIGHT_META, items }
  const libraryId = normalizePositiveInt(opts.libraryId ?? undefined)
  if (libraryId != null) message.libraryId = libraryId
  return sendExternalMessage(message)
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
