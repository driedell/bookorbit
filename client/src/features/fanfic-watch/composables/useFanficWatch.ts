import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import type { BookDetail, FanficWatch, FanficWatchUpsertRequest } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'
import { wakeExtensionPendingPullDrain } from '../lib/extension-bridge'

const PULL_POLL_MS = 1500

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
      watchState.value = value ?? null
      syncingFromBook = false
    },
  )

  const linkUrl = computed(() => {
    const field = book.value.customMetadata.find(isLinkField)
    return typeof field?.value === 'string' ? field.value.trim() : null
  })

  const canWatch = computed(() => linkUrl.value != null)
  const enabled = computed(() => watchState.value?.enabled === true)
  const updateAvailable = computed(() => watchState.value?.updateAvailable === true)
  const pullUnsupported = computed(() => watchState.value?.pullUnsupported === true)
  const pullPending = computed(() => watchState.value?.pullRequestedAt != null)
  const pullBusy = computed(() => pulling.value || pullPending.value)
  const pullProgressPercent = computed(() => {
    const raw = watchState.value?.pullProgress?.percent
    return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : null
  })
  const pullProgressDetail = computed(() => watchState.value?.pullProgress?.detail?.trim() || null)
  const pullProgressStage = computed(() => {
    const fromServer = watchState.value?.pullProgress?.stage?.trim()
    if (fromServer) return fromServer
    if (!pullPending.value) return null
    return pullProgressStageKey(pullElapsedMs.value)
  })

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
      }
    },
    { immediate: true },
  )

  onMounted(() => {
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
      const body: FanficWatchUpsertRequest = { enabled: next }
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
      wakeExtensionPendingPullDrain()
      return result.watch
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to request pull'
      throw err
    } finally {
      pulling.value = false
    }
  }

  async function dismissUpdate(): Promise<FanficWatch> {
    if (!updateAvailable.value || dismissing.value) {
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
    updateAvailable,
    pullUnsupported,
    pullPending,
    pullBusy,
    pullProgressStage,
    pullProgressDetail,
    pullProgressPercent,
    pullElapsedMs,
    saving,
    pulling,
    dismissing,
    error,
    setEnabled,
    requestPull,
    dismissUpdate,
    refreshWatch,
  }
}
