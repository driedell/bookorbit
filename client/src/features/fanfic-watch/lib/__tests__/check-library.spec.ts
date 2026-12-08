import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryFanficCheckStatus } from '@bookorbit/types'

const apiJson = vi.fn<(...args: unknown[]) => Promise<unknown>>()
const nudgeFanficUpdateBadgeRefresh = vi.fn<() => void>()
const wakeExtensionScan = vi.fn<(...args: unknown[]) => boolean>()
const toastSuccess = vi.fn<(...args: unknown[]) => void>()
const toastMessage = vi.fn<(...args: unknown[]) => void>()
const toastError = vi.fn<(...args: unknown[]) => void>()

vi.mock('@/lib/api-json', () => ({
  apiJson,
  ApiError: class ApiError extends Error {
    status = 500
    errorCode = null
    serverMessage = null
  },
}))
vi.mock('../../composables/useFanficUpdateBadgeRefresh', () => ({ nudgeFanficUpdateBadgeRefresh }))
vi.mock('../extension-bridge', () => ({ wakeExtensionScan }))
vi.mock('vue-sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    message: (...args: unknown[]) => toastMessage(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}))
vi.mock('@/i18n', () => ({
  i18n: {
    global: {
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    },
  },
}))

function running(partial: Partial<LibraryFanficCheckStatus> = {}): LibraryFanficCheckStatus {
  return {
    libraryId: 7,
    status: 'running',
    total: 2,
    checked: 0,
    updatesFound: 0,
    failed: 0,
    pendingBookIds: [1, 2],
    currentBookId: 1,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
    failures: [],
    assistNeeded: [],
    waitingForExtension: true,
    ...partial,
  }
}

describe('check-library', () => {
  beforeEach(() => {
    apiJson.mockReset()
    nudgeFanficUpdateBadgeRefresh.mockReset()
    wakeExtensionScan.mockReset()
    toastSuccess.mockReset()
    toastMessage.mockReset()
    toastError.mockReset()
    vi.resetModules()
  })

  it('POSTs start, wakes FANFIC_SCAN, polls GET until completed and toasts', async () => {
    wakeExtensionScan.mockReturnValue(true)
    apiJson
      .mockResolvedValueOnce(running())
      .mockResolvedValueOnce(running({ checked: 1, waitingForExtension: false, pendingBookIds: [2], currentBookId: 2 }))
      .mockResolvedValueOnce({
        ...running({
          status: 'completed',
          checked: 2,
          updatesFound: 1,
          waitingForExtension: false,
          pendingBookIds: [],
          currentBookId: null,
          finishedAt: '2026-01-01T00:00:02.000Z',
        }),
      })

    const { runLibraryFanficCheck } = await import('../check-library')
    const { isLibraryFanficCheckingBook, useLibraryFanficCheckBusy } = await import('../library-check-progress')

    const result = await runLibraryFanficCheck(7)
    expect(result).toEqual({ libraryId: 7, total: 2, checked: 2, updatesFound: 1, failed: 0 })
    expect(apiJson).toHaveBeenCalledWith('/api/v1/libraries/7/fanfic-watch/check', { method: 'POST' }, 'components.browseHeader.fanficCheck.failed')
    expect(wakeExtensionScan).toHaveBeenCalledWith({ libraryId: 7 })
    expect(apiJson.mock.calls.some((call) => (call[1] as { method?: string } | undefined)?.method === 'GET')).toBe(true)
    expect(nudgeFanficUpdateBadgeRefresh).toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledOnce()
    expect(useLibraryFanficCheckBusy().value).toBe(false)
    expect(isLibraryFanficCheckingBook(1)).toBe(false)
  })

  it('toasts waitingForExtension when wake fails but still polls', async () => {
    wakeExtensionScan.mockReturnValue(false)
    apiJson.mockResolvedValueOnce(running()).mockResolvedValueOnce({
      ...running({
        status: 'completed',
        checked: 1,
        waitingForExtension: false,
        pendingBookIds: [],
        currentBookId: null,
        finishedAt: '2026-01-01T00:00:02.000Z',
      }),
    })

    const { runLibraryFanficCheck } = await import('../check-library')
    await runLibraryFanficCheck(7)
    expect(toastMessage).toHaveBeenCalledWith('components.browseHeader.fanficCheck.waitingForExtension')
    expect(toastSuccess).toHaveBeenCalledOnce()
  })

  it('syncLibraryFanficCheckStatus resumes a running Nest job without toasting', async () => {
    apiJson.mockResolvedValueOnce(running({ pendingBookIds: [9], currentBookId: 9 })).mockResolvedValueOnce({
      ...running({
        status: 'completed',
        checked: 1,
        waitingForExtension: false,
        pendingBookIds: [],
        currentBookId: null,
        finishedAt: '2026-01-01T00:00:01.000Z',
      }),
    })

    const { syncLibraryFanficCheckStatus } = await import('../check-library')
    const { isLibraryFanficCheckingBook } = await import('../library-check-progress')

    const status = await syncLibraryFanficCheckStatus(7)
    expect(status.status).toBe('completed')
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(toastMessage).not.toHaveBeenCalled()
    expect(isLibraryFanficCheckingBook(9)).toBe(false)
  })
})
