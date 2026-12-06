import { describe, expect, it } from 'vitest'
import { applyLibraryFanficCheckProgress, clearLibraryFanficCheckProgress, isLibraryFanficCheckingBook } from '../library-check-progress'

describe('library-check-progress', () => {
  it('marks only pending books as checking and clears finished ones', () => {
    applyLibraryFanficCheckProgress({
      status: 'running',
      pendingBookIds: [2, 5, 9],
      currentBookId: 2,
    })
    expect(isLibraryFanficCheckingBook(2)).toBe(true)
    expect(isLibraryFanficCheckingBook(5)).toBe(true)
    expect(isLibraryFanficCheckingBook(9)).toBe(true)
    expect(isLibraryFanficCheckingBook(1)).toBe(false)

    applyLibraryFanficCheckProgress({
      status: 'running',
      pendingBookIds: [5, 9],
      currentBookId: 5,
    })
    expect(isLibraryFanficCheckingBook(2)).toBe(false)
    expect(isLibraryFanficCheckingBook(5)).toBe(true)
    expect(isLibraryFanficCheckingBook(9)).toBe(true)

    applyLibraryFanficCheckProgress({
      status: 'completed',
      pendingBookIds: [],
      currentBookId: null,
    })
    expect(isLibraryFanficCheckingBook(5)).toBe(false)
    expect(isLibraryFanficCheckingBook(9)).toBe(false)
  })

  it('clearLibraryFanficCheckProgress drops all checking ids', () => {
    applyLibraryFanficCheckProgress({
      status: 'running',
      pendingBookIds: [1],
      currentBookId: 1,
    })
    clearLibraryFanficCheckProgress()
    expect(isLibraryFanficCheckingBook(1)).toBe(false)
  })
})
