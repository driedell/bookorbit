import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import type { BookDetail, FanficWatch, FanficWatchPullProgress, FanficWatchUpsertRequest } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'
import { nudgeFanficUpdateBadgeRefresh } from './useFanficUpdateBadgeRefresh'
import { ensureExtensionHelloListener, wakeExtensionCheckNow, wakeExtensionPullUpdate } from '../lib/extension-bridge'

/** Poll often enough that chapter ticks (extension ~400ms throttle) stay visible. */
const PULL_POLL_MS = 800
/** Details Scan Fanfic: wait for extension report-update (lastCheckedAt). */
const CHECK_POLL_MS = 500
const CHECK_TIMEOUT_MS = 120_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function checkedAtMs(watch: FanficWatch | null | undefined): number {
  if (!watch?.lastCheckedAt) return 0
  const ms = Date.parse(watch.lastCheckedAt)
  return Number.isFinite(ms) ? ms : 0
}

function isLinkField(field: { key: string; label: string; type: string; value: unknown }): boolean {
  if (field.type !== 'url' || typeof field.value !== 'string' || !field.value.trim()) return false
  const key = field.key.trim().toLowerCase()
  const label = field.label.trim().toLowerCase()
  return key === 'link' || label === 'link'
}

/** Soft stage hints while waiting on the extension (before the first progress POST). */
export function pullProgressStageKey(elapsedMs: number): 'queued' | 'opening' | 'scrape' | 'epub' | 'upload' {
  if (elapsedMs < 4_000) return 'queued'
  if (elapsedMs < 8_000) return 'opening'
  if (elapsedMs < 45_000) return 'scrape'
  if (elapsedMs < 90_000) return 'epub'
  return 'upload'
}

export function pullProgressCurrentTotal(progress: FanficWatchPullProgress | null | undefined): {
  current: number | null
  total: number | null
} {
  const current = typeof progress?.current === 'number' && Number.isFinite(progress.current) ? progress.current : null
  const total = typeof progress?.total === 'number' && Number.isFinite(progress.total) && progress.total > 0 ? progress.total : null
  return { current, total }
}

/** Prefer server percent; otherwise map current/total into 0–100 for a determinate bar. */
export function resolvePullProgressPercent(progress: FanficWatchPullProgress | null | undefined): number | null {
  const raw = progress?.percent
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(100, Math.max(0, raw))
  }
  const { current, total } = pullProgressCurrentTotal(progress)
  if (current == null || total == null || total <= 0) return null
  return Math.min(100, Math.max(0, Math.round((current / total) * 100)))
}

/** Prefer server detail; otherwise synthesize chapter/stage copy when current/total exist. */
export function resolvePullProgressDetail(progress: FanficWatchPullProgress | null | undefined, fallbackStage: string | null): string | null {
  const fromServer = progress?.detail?.trim()
  if (fromServer) return fromServer

  const { current, total } = pullProgressCurrentTotal(progress)
  const stage = (progress?.stage?.trim() || fallbackStage || '').toLowerCase()

  if (current != null && total != null) {
    if (stage === 'scrape' || stage === 'scraping' || stage === 'chapters' || !stage) {
      return `Fetching chapter ${current}/${total}…`
    }
    return `${current}/${total}`
  }

  return null
}

function progressUpdatedAtMs(progress: FanficWatchPullProgress | null | undefined): number {
  if (!progress?.updatedAt) return 0
  const ms = Date.parse(progress.updatedAt)
  return Number.isFinite(ms) ? ms : 0
}

/** Keep fresher local pullProgress when the book prop still has a stale/queued snapshot. */
export function mergeWatchFromBook(local: FanficWatch | null, fromBook: FanficWatch | null): FanficWatch | null {
  if (fromBook == null) return null
  if (local == null) return fromBook
  if (!local.pullRequestedAt || !fromBook.pullRequestedAt) return fromBook
  if (local.pullRequestedAt !== fromBook.pullRequestedAt) return fromBook

  const localAt = progressUpdatedAtMs(local.pullProgress)
  const bookAt = progressUpdatedAtMs(fromBook.pullProgress)
  if (localAt > bookAt) {
    return {
      ...fromBook,
      pullRequestedAt: local.pullRequestedAt,
      pullProgress: local.pullProgress,
    }
  }
  return fromBook
}

export function useFanficWatch(book: Ref<BookDetail>, opts?: { onPullCompleted?: (watch: FanficWatch) => void }) {
  const watchState = ref<FanficWatch | null>(book.value.fanficWatch ?? null)
  const saving = ref(false)
  const pulling = ref(false)
  const dismissing = ref(false)
  const error = ref<string | null>(null)
  const pullElapsedMs = ref(0)
  let syncingFromBook = false
  let pullPollTimer: ReturnType<typeof setInterval> | null = null
  let pullElapsedTimer: ReturnType<typeof setInterval> | null = null

  watch(
    () => book.value.fanficWatch,
    (value) => {
      syncingFromBook = true
      watchState.value = mergeWatchFromBook(watchState.value, value ?? null)
      syncingFromBook = false
    },
  )

  const linkUrl = computed(() => {
    const field = book.value.customMetadata.find(isLinkField)
    return typeof field?.value === 'string' ? field.value.trim() : null
  })

  const canWatch = computed(() => linkUrl.value != null)
  const enabled = computed(() => watchState.value?.enabled === true)
  const autoPull = computed(() => watchState.value?.autoPull === true)
  const updateAvailable = computed(() => watchState.value?.updateAvailable === true)
  const newContentUnread = computed(() => watchState.value?.newContentUnread === true)
  const pullUnsupported = computed(() => watchState.value?.pullUnsupported === true)
  const pullPending = computed(() => watchState.value?.pullRequestedAt != null)
  const pullBusy = computed(() => pulling.value || pullPending.value)

  const softStage = computed(() => {
    if (!pullPending.value) return null
    return pullProgressStageKey(pullElapsedMs.value)
  })

  const pullProgressStage = computed(() => {
    const fromServer = watchState.value?.pullProgress?.stage?.trim()
    if (fromServer) return fromServer
    return softStage.value
  })

  const pullProgressCurrent = computed(() => pullProgressCurrentTotal(watchState.value?.pullProgress).current)
  const pullProgressTotal = computed(() => pullProgressCurrentTotal(watchState.value?.pullProgress).total)
  const pullProgressPercent = computed(() => resolvePullProgressPercent(watchState.value?.pullProgress))
  const pullProgressDetail = computed(() => resolvePullProgressDetail(watchState.value?.pullProgress, pullProgressStage.value))

  function stopPullPolling() {
    if (pullPollTimer != null) {
      clearInterval(pullPollTimer)
      pullPollTimer = null
    }
    if (pullElapsedTimer != null) {
      clearInterval(pullElapsedTimer)
      pullElapsedTimer = null
    }
  }

  function startPullPolling() {
    stopPullPolling()
    const startedAt = Date.parse(watchState.value?.pullRequestedAt ?? '') || Date.now()
    pullElapsedMs.value = Math.max(0, Date.now() - startedAt)
    pullElapsedTimer = setInterval(() => {
      pullElapsedMs.value = Math.max(0, Date.now() - startedAt)
    }, 500)
    pullPollTimer = setInterval(() => {
      void refreshWatch()
    }, PULL_POLL_MS)
    void refreshWatch()
  }

  async function refreshWatch() {
    if (!canWatch.value) {
      watchState.value = null
      return null
    }
    try {
      const result = await apiJson<FanficWatch | null>(`/api/v1/books/${book.value.id}/fanfic-watch`, { method: 'GET' }, 'fanficWatch.loadFailed')
      if (!syncingFromBook) watchState.value = result
      return result
    } catch {
      return watchState.value
    }
  }

  watch(
    pullPending,
    (pending, wasPending) => {
      if (pending) {
        startPullPolling()
        return
      }
      stopPullPolling()
      pullElapsedMs.value = 0
      if (wasPending && watchState.value) {
        opts?.onPullCompleted?.(watchState.value)
        nudgeFanficUpdateBadgeRefresh()
      }
    },
    { immediate: true },
  )

  onMounted(() => {
    ensureExtensionHelloListener()
    if (book.value.fanficWatch == null && canWatch.value) {
      void refreshWatch()
    }
  })

  onUnmounted(() => {
    stopPullPolling()
  })

  async function setEnabled(next: boolean): Promise<FanficWatch> {
    if (!canWatch.value || saving.value) {
      throw new Error('Watch unavailable')
    }
    saving.value = true
    error.value = null
    try {
      const body: FanficWatchUpsertRequest = { enabled: next, ...(next ? {} : { autoPull: false }) }
      const result = await apiJson<FanficWatch>(
        `/api/v1/books/${book.value.id}/fanfic-watch`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        'fanficWatch.upsertFailed',
      )
      watchState.value = result
      return result
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to update watch'
      throw err
    } finally {
      saving.value = false
    }
  }

  async function setAutoPull(next: boolean): Promise<FanficWatch> {
    if (!canWatch.value || !enabled.value || saving.value) {
      throw new Error('Auto-pull unavailable')
    }
    saving.value = true
    error.value = null
    try {
      const body: FanficWatchUpsertRequest = { enabled: true, autoPull: next }
      const result = await apiJson<FanficWatch>(
        `/api/v1/books/${book.value.id}/fanfic-watch`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        'fanficWatch.upsertFailed',
      )
      watchState.value = result
      // Enabling auto-pull while Update available may enqueue pullRequestedAt; wake extension drain.
      if (next && result.pullRequestedAt) {
        wakeExtensionPullUpdate({
          bookId: book.value.id,
          linkUrl: result.sourceUrl ?? linkUrl.value,
          libraryId: result.libraryId,
        })
      }
      return result
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to update auto-pull'
      throw err
    } finally {
      saving.value = false
    }
  }

  async function requestPull(): Promise<FanficWatch> {
    if (!enabled.value || pulling.value || pullUnsupported.value) {
      throw new Error('Pull unavailable')
    }
    pulling.value = true
    error.value = null
    try {
      const result = await apiJson<{ watch: FanficWatch }>(
        `/api/v1/books/${book.value.id}/fanfic-watch/pull`,
        { method: 'POST' },
        'fanficWatch.pullFailed',
      )
      watchState.value = result.watch
      // Extension owns EPUB gather (nestOwnsPull false): wake FANFIC_PULL_WAKE / pending-pull drain.
      wakeExtensionPullUpdate({
        bookId: book.value.id,
        linkUrl: result.watch.sourceUrl ?? linkUrl.value,
        libraryId: result.watch.libraryId,
      })
      nudgeFanficUpdateBadgeRefresh()
      return result.watch
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to request pull'
      throw err
    } finally {
      pulling.value = false
    }
  }

  const checking = ref(false)
  async function checkNow(): Promise<FanficWatch> {
    if (!enabled.value || checking.value || pullUnsupported.value) {
      throw new Error('Check unavailable')
    }
    checking.value = true
    error.value = null
    try {
      // Nest enqueues this book for extension light-meta (does not scrape AO3/FFN itself).
      const queued = await apiJson<FanficWatch>(`/api/v1/books/${book.value.id}/fanfic-watch/check`, { method: 'POST' }, 'fanficWatch.checkFailed')
      watchState.value = queued
      const baselineCheckedAt = checkedAtMs(queued)

      const woke = wakeExtensionCheckNow({ bookId: book.value.id })
      if (!woke) {
        throw new Error('Chrome extension is required to scan FanFic updates')
      }

      const deadline = Date.now() + CHECK_TIMEOUT_MS
      let result = queued
      while (Date.now() < deadline) {
        await sleep(CHECK_POLL_MS)
        const latest = await apiJson<FanficWatch | null>(`/api/v1/books/${book.value.id}/fanfic-watch`, { method: 'GET' }, 'fanficWatch.checkFailed')
        if (!latest) continue
        watchState.value = latest
        if (checkedAtMs(latest) > baselineCheckedAt) {
          result = latest
          break
        }
        // Auto-pull may queue mid-scan; wake Pull as soon as Nest sets pullRequestedAt.
        if (latest.pullRequestedAt && latest.pullRequestedAt !== queued.pullRequestedAt) {
          wakeExtensionPullUpdate({
            bookId: book.value.id,
            linkUrl: latest.sourceUrl ?? linkUrl.value,
            libraryId: latest.libraryId,
          })
        }
      }

      if (checkedAtMs(result) <= baselineCheckedAt) {
        throw new Error('Timed out waiting for the Chrome extension to finish scanning')
      }

      if (result.pullRequestedAt) {
        wakeExtensionPullUpdate({
          bookId: book.value.id,
          linkUrl: result.sourceUrl ?? linkUrl.value,
          libraryId: result.libraryId,
        })
      }
      nudgeFanficUpdateBadgeRefresh()
      return result
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to scan FanFic'
      throw err
    } finally {
      checking.value = false
    }
  }

  async function dismissUpdate(): Promise<FanficWatch> {
    // Allow dismiss while Pull is stuck/pending so the UI can recover without an extension error POST.
    if ((!updateAvailable.value && !pullPending.value) || dismissing.value) {
      throw new Error('Dismiss unavailable')
    }
    dismissing.value = true
    error.value = null
    try {
      const result = await apiJson<FanficWatch>(
        `/api/v1/books/${book.value.id}/fanfic-watch/dismiss`,
        { method: 'POST' },
        'fanficWatch.dismissFailed',
      )
      watchState.value = result
      nudgeFanficUpdateBadgeRefresh()
      return result
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to dismiss update'
      throw err
    } finally {
      dismissing.value = false
    }
  }

  return {
    watchState,
    linkUrl,
    canWatch,
    enabled,
    autoPull,
    updateAvailable,
    newContentUnread,
    pullUnsupported,
    pullPending,
    pullBusy,
    pullProgressStage,
    pullProgressDetail,
    pullProgressPercent,
    pullProgressCurrent,
    pullProgressTotal,
    pullElapsedMs,
    saving,
    pulling,
    checking,
    dismissing,
    error,
    setEnabled,
    setAutoPull,
    requestPull,
    checkNow,
    dismissUpdate,
    refreshWatch,
  }
}
