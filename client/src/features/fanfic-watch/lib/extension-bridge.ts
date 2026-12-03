/** Optional Chrome extension id for externally_connectable wake (Pull / drain). */
const EXTENSION_ID_STORAGE_KEY = 'bookorbit:chromeExtensionId'

type ChromeRuntime = {
  sendMessage: (extensionId: string, message: unknown, responseCallback?: (response: unknown) => void) => void
  lastError?: { message?: string }
}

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

/**
 * Ask the extension to drain pending pulls immediately (avoids waiting up to ~1m for the alarm).
 * No-op when the extension id is unknown or chrome.runtime is unavailable.
 */
export function wakeExtensionPendingPullDrain(): void {
  const extensionId = getChromeExtensionId()
  const runtime = chromeRuntime()
  if (!extensionId || !runtime) return
  try {
    runtime.sendMessage(extensionId, { type: 'FANFIC_DRAIN_PENDING_PULLS' }, () => {
      void runtime.lastError
    })
  } catch {
    // Extension missing or origin not externally_connectable
  }
}
