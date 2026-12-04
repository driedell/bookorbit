import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import type { BookCard } from '@bookorbit/types'
import {
  applyFanficUpdateFlags,
  FANFIC_BADGE_FAST_POLL_MS,
  nudgeFanficUpdateBadgeRefresh,
  useFanficUpdateBadgeRefresh,
} from '../useFanficUpdateBadgeRefresh'

const { apiMock, onBooksChanged } = vi.hoisted(() => ({
  apiMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  onBooksChanged: (cb: () => void) => {
    void cb
    return () => undefined
  },
}))

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}))

vi.mock('@/features/book/composables/useBookEvents', () => ({
  useBookEvents: () => ({ onBooksChanged }),
}))

function makeBook(partial: Partial<BookCard> & Pick<BookCard, 'id'>): BookCard {
  return {
    title: `Book ${partial.id}`,
    authors: [],
    series: null,
    seriesIndex: null,
    coverUrl: null,
    format: 'EPUB',
    status: 'unread',
    rating: null,
    progress: null,
    ...partial,
  } as BookCard
}

function okList(bookIds: number[]) {
  return {
    ok: true,
    json: async () => ({
      items: bookIds.map((bookId) => ({
        id: bookId,
        bookId,
        updateAvailable: true,
      })),
    }),
  }
}

describe('applyFanficUpdateFlags', () => {
  it('sets and clears only books whose flag changed', () => {
    const books = [makeBook({ id: 1, fanficUpdateAvailable: true }), makeBook({ id: 2 }), makeBook({ id: 3, fanficUpdateAvailable: true })]
    const patches = applyFanficUpdateFlags(books, new Set([2, 3]))
    expect(patches).toEqual([
      expect.objectContaining({ id: 1, fanficUpdateAvailable: false }),
      expect.objectContaining({ id: 2, fanficUpdateAvailable: true }),
    ])
  })
})

describe('useFanficUpdateBadgeRefresh', () => {
  let scope: EffectScope

  beforeEach(() => {
    vi.useFakeTimers()
    apiMock.mockReset()
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('patches loaded cards from the update-available watch list', async () => {
    apiMock.mockResolvedValue(okList([2]))
    const books = ref([makeBook({ id: 1 }), makeBook({ id: 2 }), makeBook({ id: 3, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))

    await vi.waitFor(() => expect(updateBooks).toHaveBeenCalled())
    expect(apiMock).toHaveBeenCalledWith('/api/v1/fanfic-watches?updateAvailable=true')
    expect(updateBooks).toHaveBeenCalledWith([
      expect.objectContaining({ id: 2, fanficUpdateAvailable: true }),
      expect.objectContaining({ id: 3, fanficUpdateAvailable: false }),
    ])
  })

  it('polls faster while a New badge is still visible', async () => {
    apiMock.mockResolvedValue(okList([1]))
    const books = ref([makeBook({ id: 1, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1))

    await vi.advanceTimersByTimeAsync(FANFIC_BADGE_FAST_POLL_MS)
    expect(apiMock).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(FANFIC_BADGE_FAST_POLL_MS)
    expect(apiMock).toHaveBeenCalledTimes(3)
  })

  it('refreshes immediately when nudged after a Pull request', async () => {
    apiMock.mockResolvedValue(okList([]))
    const books = ref([makeBook({ id: 1, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenCalledTimes(1))

    nudgeFanficUpdateBadgeRefresh()
    await vi.waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2))
  })
})
