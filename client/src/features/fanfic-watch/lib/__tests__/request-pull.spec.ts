import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiJson = vi.fn<(...args: unknown[]) => Promise<unknown>>()
const wakeExtensionPullUpdate = vi.fn<(opts: { bookId: number; linkUrl?: string | null; libraryId?: number | null }) => void>()
const nudgeFanficUpdateBadgeRefresh = vi.fn<() => void>()

vi.mock('@/lib/api-json', () => ({ apiJson }))
vi.mock('../extension-bridge', () => ({ wakeExtensionPullUpdate }))
vi.mock('../../composables/useFanficUpdateBadgeRefresh', () => ({ nudgeFanficUpdateBadgeRefresh }))

describe('requestFanficPull', () => {
  beforeEach(() => {
    apiJson.mockReset()
    wakeExtensionPullUpdate.mockReset()
    nudgeFanficUpdateBadgeRefresh.mockReset()
  })

  it('posts pull then wakes the extension with watch source fields', async () => {
    apiJson.mockResolvedValue({
      watch: {
        id: 1,
        bookId: 42,
        libraryId: 7,
        sourceUrl: 'https://archiveofourown.org/works/1',
        updateAvailable: true,
        newContentUnread: false,
        contentDownloadedAt: null,
      },
    })

    const { requestFanficPull } = await import('../request-pull')
    const watch = await requestFanficPull(42)

    expect(apiJson).toHaveBeenCalledWith('/api/v1/books/42/fanfic-watch/pull', { method: 'POST' }, 'fanficWatch.pullFailed')
    expect(wakeExtensionPullUpdate).toHaveBeenCalledWith({
      bookId: 42,
      linkUrl: 'https://archiveofourown.org/works/1',
      libraryId: 7,
    })
    expect(nudgeFanficUpdateBadgeRefresh).toHaveBeenCalledOnce()
    expect(watch.bookId).toBe(42)
  })
})
