import { computed, onMounted, ref, watch, type Ref } from 'vue'
import type { BookDetail, FanficWatch, FanficWatchUpsertRequest } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'

function isLinkField(field: { key: string; label: string; type: string; value: unknown }): boolean {
  if (field.type !== 'url' || typeof field.value !== 'string' || !field.value.trim()) return false
  const key = field.key.trim().toLowerCase()
  const label = field.label.trim().toLowerCase()
  return key === 'link' || label === 'link'
}

export function useFanficWatch(book: Ref<BookDetail>) {
  const watchState = ref<FanficWatch | null>(book.value.fanficWatch ?? null)
  const saving = ref(false)
  const pulling = ref(false)
  const dismissing = ref(false)
  const error = ref<string | null>(null)
  let syncingFromBook = false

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

  onMounted(() => {
    if (book.value.fanficWatch == null && canWatch.value) {
      void refreshWatch()
    }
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
