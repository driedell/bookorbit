import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import type { BookCard } from '@bookorbit/types'
import {
  applyFanficBadgeFlags,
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

function okUpdateList(bookIds: number[]) {
  return {
    ok: true,
    json: async () => ({
      items: bookIds.map((bookId) => ({
        id: bookId,
        bookId,
        updateAvailable: true,
        newContentUnread: false,
      })),
    }),
  }
}

function okDownloadedList(bookIds: number[]) {
  return {
    ok: true,
    json: async () => ({
      items: bookIds.map((bookId) => ({
        id: bookId,
        bookId,
        updateAvailable: false,
        newContentUnread: true,
      })),
    }),
  }
}

function mockBadgeLists(updateIds: number[], downloadedIds: number[] = []) {
  apiMock.mockImplementation(async (url: unknown) => {
    const path = String(url)
    if (path.includes('newContentUnread=true')) return okDownloadedList(downloadedIds)
    return okUpdateList(updateIds)
  })
}

describe('applyFanficUpdateFlags', () => {
  it('sets and clears only books whose flag changed', () => {
    const books = [makeBook({ id: 1, fanficUpdateAvailable: true }), makeBook({ id: 2 }), makeBook({ id: 3, fanficUpdateAvailable: true })]
    const patches = applyFanficUpdateFlags(books, new Set([2, 3]))
    expect(patches).toEqual([
      expect.objectContaining({ id: 1, fanficUpdateAvailable: false, fanficNewContentUnread: false }),
      expect.objectContaining({ id: 2, fanficUpdateAvailable: true, fanficNewContentUnread: false }),
    ])
  })
})

describe('applyFanficBadgeFlags', () => {
  it('patches update and downloaded flags independently', () => {
    const books = [makeBook({ id: 1, fanficUpdateAvailable: true }), makeBook({ id: 2, fanficNewContentUnread: true }), makeBook({ id: 3 })]
    const patches = applyFanficBadgeFlags(books, {
      updateAvailable: new Set([3]),
      newContentUnread: new Set([2]),
    })
    expect(patches).toEqual([
      expect.objectContaining({ id: 1, fanficUpdateAvailable: false, fanficNewContentUnread: false }),
      expect.objectContaining({ id: 3, fanficUpdateAvailable: true, fanficNewContentUnread: false }),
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

  it('patches loaded cards from update-available and downloaded lists', async () => {
    mockBadgeLists([2], [1])
    const books = ref([makeBook({ id: 1 }), makeBook({ id: 2 }), makeBook({ id: 3, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))

    await vi.waitFor(() => expect(updateBooks).toHaveBeenCalled())
    expect(apiMock).toHaveBeenCalledWith('/api/v1/fanfic-watches?updateAvailable=true')
    expect(apiMock).toHaveBeenCalledWith('/api/v1/fanfic-watches?newContentUnread=true')
    expect(updateBooks).toHaveBeenCalledWith([
      expect.objectContaining({ id: 1, fanficUpdateAvailable: false, fanficNewContentUnread: true }),
      expect.objectContaining({ id: 2, fanficUpdateAvailable: true, fanficNewContentUnread: false }),
      expect.objectContaining({ id: 3, fanficUpdateAvailable: false, fanficNewContentUnread: false }),
    ])
  })

  it('polls faster while a badge is still visible', async () => {
    mockBadgeLists([1])
    const books = ref([makeBook({ id: 1, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenCalled())
    const afterFirst = apiMock.mock.calls.length

    await vi.advanceTimersByTimeAsync(FANFIC_BADGE_FAST_POLL_MS)
    expect(apiMock.mock.calls.length).toBeGreaterThan(afterFirst)

    const afterSecond = apiMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(FANFIC_BADGE_FAST_POLL_MS)
    expect(apiMock.mock.calls.length).toBeGreaterThan(afterSecond)
  })

  it('refreshes immediately when nudged after a Pull request', async () => {
    mockBadgeLists([])
    const books = ref([makeBook({ id: 1, fanficUpdateAvailable: true })])
    const updateBooks = vi.fn<(cards: BookCard[]) => void>()
    scope.run(() => useFanficUpdateBadgeRefresh({ books, updateBooks }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenCalled())
    const afterFirst = apiMock.mock.calls.length

    nudgeFanficUpdateBadgeRefresh()
    await vi.waitFor(() => expect(apiMock.mock.calls.length).toBeGreaterThan(afterFirst))
  })
})
