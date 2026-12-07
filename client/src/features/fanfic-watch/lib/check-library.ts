import type { LibraryFanficCheckStatus } from '@bookorbit/types'
import { ApiError, apiJson } from '@/lib/api-json'
import { nudgeFanficUpdateBadgeRefresh } from '../composables/useFanficUpdateBadgeRefresh'
import { i18n } from '@/i18n'
import { toast } from 'vue-sonner'
import { wakeExtensionAssistLightMeta } from './extension-bridge'
import { applyLibraryFanficCheckProgress, clearLibraryFanficCheckProgress, setLibraryFanficCheckBusy } from './library-check-progress'

export type LibraryFanficCheckResult = {
  libraryId: number
  total: number
  checked: number
  updatesFound: number
  failed: number
}

const POLL_MS = 200

/** Active pollers keyed by libraryId so mount-resume and click share one loop. */
const activePollers = new Map<number, Promise<LibraryFanficCheckStatus>>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function toastLibraryCheckResult(result: Pick<LibraryFanficCheckStatus, 'total' | 'checked' | 'updatesFound' | 'failed'>) {
  const t = i18n.global.t
  if (result.total === 0) {
    toast.message(t('components.browseHeader.fanficCheck.none'))
    return
  }
  if (result.failed > 0 && result.checked === 0) {
    toast.error(t('components.browseHeader.fanficCheck.allFailed', { failed: result.failed }))
    return
  }
  const toastKey = result.failed > 0 ? 'components.browseHeader.fanficCheck.doneWithFailures' : 'components.browseHeader.fanficCheck.done'
  toast.success(
    t(toastKey, {
      checked: result.checked,
      updates: result.updatesFound,
      failed: result.failed,
    }),
  )
}

function toResult(status: LibraryFanficCheckStatus): LibraryFanficCheckResult {
  return {
    libraryId: status.libraryId,
    total: status.total,
    checked: status.checked,
    updatesFound: status.updatesFound,
    failed: status.failed,
  }
}

/** Wake the thin extension for AO3 books Nest could not light-check (429/timeout). */
function maybeWakeAssistLightMeta(status: LibraryFanficCheckStatus): void {
  const items = Array.isArray(status.assistNeeded) ? status.assistNeeded : []
  if (items.length === 0) return
  const woke = wakeExtensionAssistLightMeta({ libraryId: status.libraryId, items })
  if (woke) {
    // Assisted report-update is async; nudge badges shortly after wake.
    window.setTimeout(() => nudgeFanficUpdateBadgeRefresh(), 2500)
  }
}

async function fetchLibraryCheckStatus(libraryId: number): Promise<LibraryFanficCheckStatus> {
  return apiJson<LibraryFanficCheckStatus>(
    `/api/v1/libraries/${libraryId}/fanfic-watch/check`,
    { method: 'GET' },
    'components.browseHeader.fanficCheck.failed',
  )
}

async function pollUntilSettled(libraryId: number, initial?: LibraryFanficCheckStatus): Promise<LibraryFanficCheckStatus> {
  const existing = activePollers.get(libraryId)
  if (existing) return existing

  const run = (async () => {
    setLibraryFanficCheckBusy(true)
    let status = initial ?? (await fetchLibraryCheckStatus(libraryId))
    let lastChecked = status.checked
    let lastPendingCount = status.pendingBookIds.length
    applyLibraryFanficCheckProgress(status)

    while (status.status === 'running') {
      await sleep(POLL_MS)
      status = await fetchLibraryCheckStatus(libraryId)
      applyLibraryFanficCheckProgress(status)
      // When a book leaves pending, drop Checking and restore Update / New / none from watches.
      if (status.checked !== lastChecked || status.pendingBookIds.length !== lastPendingCount) {
        lastChecked = status.checked
        lastPendingCount = status.pendingBookIds.length
        nudgeFanficUpdateBadgeRefresh()
      }
    }

    clearLibraryFanficCheckProgress()
    nudgeFanficUpdateBadgeRefresh()
    return status
  })().finally(() => {
    activePollers.delete(libraryId)
  })

  activePollers.set(libraryId, run)
  return run
}

/**
 * Resume a Nest library light-check after refresh/mount.
 * If Nest reports running, keeps the header Checking and polls until done (no completion toast).
 */
export async function syncLibraryFanficCheckStatus(libraryId: number): Promise<LibraryFanficCheckStatus> {
  const status = await fetchLibraryCheckStatus(libraryId)
  if (status.status !== 'running') {
    clearLibraryFanficCheckProgress()
    return status
  }
  return pollUntilSettled(libraryId, status)
}

/** Nest light-meta check for every Watch+Link book in a library; toast + badge nudge. */
export async function runLibraryFanficCheck(libraryId: number): Promise<LibraryFanficCheckResult> {
  const t = i18n.global.t
  try {
    const started = await apiJson<LibraryFanficCheckStatus>(
      `/api/v1/libraries/${libraryId}/fanfic-watch/check`,
      { method: 'POST' },
      'components.browseHeader.fanficCheck.failed',
    )
    applyLibraryFanficCheckProgress(started)
    setLibraryFanficCheckBusy(true)

    if (started.status !== 'running') {
      clearLibraryFanficCheckProgress()
      toastLibraryCheckResult(started)
      if (started.checked > 0 || started.updatesFound > 0) nudgeFanficUpdateBadgeRefresh()
      return toResult(started)
    }

    const finished = await pollUntilSettled(libraryId, started)
    maybeWakeAssistLightMeta(finished)
    nudgeFanficUpdateBadgeRefresh()
    toastLibraryCheckResult(finished)
    return toResult(finished)
  } catch (err) {
    clearLibraryFanficCheckProgress()
    const serverMsg =
      err instanceof ApiError && err.serverMessage && !/^internal server error$/i.test(err.serverMessage.trim()) ? err.serverMessage.trim() : null
    toast.error(serverMsg || (err instanceof Error ? err.message : t('components.browseHeader.fanficCheck.failed')))
    throw err
  }
}
