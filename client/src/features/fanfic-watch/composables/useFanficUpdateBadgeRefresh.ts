import { getCurrentScope, onScopeDispose, watch, type Ref } from 'vue'
import type { BookCard, FanficWatchListResponse } from '@bookorbit/types'
import { api } from '@/lib/api'
import { useBookEvents } from '@/features/book/composables/useBookEvents'

/** Quiet background sync while a library listing stays open. */
export const FANFIC_BADGE_POLL_MS = 15_000
/** Faster while any loaded card still shows New (waiting for Pull replace / dismiss). */
export const FANFIC_BADGE_FAST_POLL_MS = 2_500

type BadgeRefreshOptions = {
  books: Ref<BookCard[]>
  updateBooks: (cards: BookCard[]) => void
}

/**
 * Keeps `fanficUpdateAvailable` on loaded library cards in sync without a full page reload.
 * Soft-patches card flags from `GET /fanfic-watches?updateAvailable=true` on an interval, when the
 * tab becomes visible, after `books:changed`, and when `nudgeFanficUpdateBadgeRefresh()` runs
 * (e.g. right after a library Pull request).
 */
const followers = new Set<() => void>()

export function nudgeFanficUpdateBadgeRefresh(): void {
  for (const refresh of followers) refresh()
}

export function applyFanficUpdateFlags(books: readonly BookCard[], flaggedIds: ReadonlySet<number>): BookCard[] {
  const patches: BookCard[] = []
  for (const book of books) {
    const next = flaggedIds.has(book.id)
    const current = book.fanficUpdateAvailable === true
    if (current === next) continue
    patches.push(next ? { ...book, fanficUpdateAvailable: true } : { ...book, fanficUpdateAvailable: false })
  }
  return patches
}

export function useFanficUpdateBadgeRefresh(options: BadgeRefreshOptions): void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let readAgain = false
  let disposed = false
  let generation = 0

  function clearTimer() {
    if (timer) clearTimeout(timer)
    timer = null
  }

  function hasVisibleUpdates(): boolean {
    return options.books.value.some((book) => book.fanficUpdateAvailable === true)
  }

  function schedule(delay = FANFIC_BADGE_POLL_MS) {
    if (disposed) return
    clearTimer()
    const wait = hasVisibleUpdates() ? Math.min(delay, FANFIC_BADGE_FAST_POLL_MS) : delay
    timer = setTimeout(() => {
      timer = null
      void refresh()
    }, wait)
  }

  async function refresh(): Promise<void> {
    if (disposed) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      schedule()
      return
    }
    if (reading) {
      readAgain = true
      return
    }
    reading = true
    const started = generation
    try {
      const res = await api('/api/v1/fanfic-watches?updateAvailable=true')
      if (res.ok && !disposed && started === generation) {
        const data = (await res.json()) as FanficWatchListResponse
        const flagged = new Set(data.items.filter((item) => item.updateAvailable).map((item) => item.bookId))
        const patches = applyFanficUpdateFlags(options.books.value, flagged)
        if (patches.length > 0) options.updateBooks(patches)
      }
    } catch {
      // Best effort: the next poll / focus / books:changed tries again.
    }
    reading = false
    if (disposed || started !== generation) return
    if (readAgain) {
      readAgain = false
      void refresh()
      return
    }
    schedule()
  }

  function nudge() {
    clearTimer()
    void refresh()
  }

  followers.add(nudge)

  const stopBooksChanged = useBookEvents().onBooksChanged(nudge)

  function onVisibility() {
    if (document.visibilityState === 'visible') nudge()
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility)
  }

  watch(
    () => options.books.value.length,
    (length, previous) => {
      // Newly loaded blocks may still carry a stale snapshot from the initial fetch.
      if (length > previous) nudge()
    },
  )

  void refresh()

  function dispose() {
    if (disposed) return
    disposed = true
    generation += 1
    followers.delete(nudge)
    stopBooksChanged()
    clearTimer()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }
}
