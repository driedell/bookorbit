import { computed, ref, type Ref } from 'vue'
import type { LibraryFanficCheckStatus } from '@bookorbit/types'

/** Book ids still waiting on (or currently in) a library light-check. */
const checkingBookIds = ref<ReadonlySet<number>>(new Set())

/** True while any library light-check poller considers work in flight. */
const libraryCheckBusy = ref(false)

export function getLibraryFanficCheckingBookIds(): ReadonlySet<number> {
  return checkingBookIds.value
}

export function isLibraryFanficCheckingBook(bookId: number): boolean {
  return checkingBookIds.value.has(bookId)
}

export function useLibraryFanficCheckingBook(bookId: Ref<number> | (() => number)) {
  return computed(() => {
    const id = typeof bookId === 'function' ? bookId() : bookId.value
    return checkingBookIds.value.has(id)
  })
}

export function useLibraryFanficCheckBusy() {
  return computed(() => libraryCheckBusy.value)
}

export function setLibraryFanficCheckBusy(busy: boolean) {
  libraryCheckBusy.value = busy
}

/**
 * Apply Nest progress: only books still in `pendingBookIds` (plus current) show Checking.
 * Finished books clear immediately so Update / Ready / none can show again.
 */
export function applyLibraryFanficCheckProgress(status: Pick<LibraryFanficCheckStatus, 'status' | 'pendingBookIds' | 'currentBookId'>) {
  if (status.status !== 'running') {
    checkingBookIds.value = new Set()
    return
  }
  // Server pendingBookIds already includes the current book while it fetches.
  checkingBookIds.value = new Set(status.pendingBookIds)
}

export function clearLibraryFanficCheckProgress() {
  checkingBookIds.value = new Set()
  libraryCheckBusy.value = false
}
