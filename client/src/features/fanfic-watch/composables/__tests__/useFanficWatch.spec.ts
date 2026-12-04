import { describe, expect, it } from 'vitest'
import type { FanficWatch, FanficWatchPullProgress } from '@bookorbit/types'
import { mergeWatchFromBook, pullProgressStageKey, resolvePullProgressDetail, resolvePullProgressPercent } from '../useFanficWatch'

function progress(partial: Partial<FanficWatchPullProgress>): FanficWatchPullProgress {
  return {
    stage: 'scrape',
    detail: null,
    percent: null,
    current: null,
    total: null,
    mode: 'offscreen',
    updatedAt: '2026-03-03T21:00:00.000Z',
    ...partial,
  }
}

function watch(partial: Partial<FanficWatch> & Pick<FanficWatch, 'pullRequestedAt' | 'pullProgress'>): FanficWatch {
  return {
    id: 1,
    bookId: 1,
    libraryId: 1,
    enabled: true,
    autoPull: false,
    sourceUrl: 'https://archiveofourown.org/works/1',
    site: 'ao3',
    bookTitle: 'Test',
    organizationMode: 'book_per_folder',
    pullUnsupported: false,
    baselineChapterCount: 1,
    baselineUpdatedAt: null,
    baselineWordCount: null,
    remoteChapterCount: 12,
    remoteUpdatedAt: null,
    remoteWordCount: null,
    updateAvailable: true,
    updateAvailableAt: null,
    newContentUnread: false,
    contentDownloadedAt: null,
    lastCheckedAt: null,
    lastPulledAt: null,
    createdAt: '2026-03-03T20:00:00.000Z',
    updatedAt: '2026-03-03T21:00:00.000Z',
    ...partial,
  }
}

describe('pullProgressStageKey', () => {
  it('returns queued then opening/scrape/epub/upload by elapsed time', () => {
    expect(pullProgressStageKey(0)).toBe('queued')
    expect(pullProgressStageKey(3_999)).toBe('queued')
    expect(pullProgressStageKey(4_000)).toBe('opening')
    expect(pullProgressStageKey(7_999)).toBe('opening')
    expect(pullProgressStageKey(8_000)).toBe('scrape')
    expect(pullProgressStageKey(44_999)).toBe('scrape')
    expect(pullProgressStageKey(45_000)).toBe('epub')
    expect(pullProgressStageKey(90_000)).toBe('upload')
  })
})

describe('resolvePullProgressPercent', () => {
  it('prefers server percent when present', () => {
    expect(resolvePullProgressPercent(progress({ percent: 28, current: 3, total: 12 }))).toBe(28)
  })

  it('derives percent from current/total when percent is null', () => {
    expect(resolvePullProgressPercent(progress({ current: 3, total: 12 }))).toBe(25)
  })

  it('returns null when neither percent nor counts are usable', () => {
    expect(resolvePullProgressPercent(progress({}))).toBeNull()
    expect(resolvePullProgressPercent(null)).toBeNull()
  })
})

describe('resolvePullProgressDetail', () => {
  it('prefers server detail', () => {
    expect(resolvePullProgressDetail(progress({ detail: 'Fetching chapter 3/12…', current: 3, total: 12 }), 'scrape')).toBe('Fetching chapter 3/12…')
  })

  it('synthesizes chapter detail from current/total', () => {
    expect(resolvePullProgressDetail(progress({ current: 3, total: 12 }), 'scrape')).toBe('Fetching chapter 3/12…')
  })
})

describe('mergeWatchFromBook', () => {
  it('keeps fresher local pullProgress while the same pull is pending', () => {
    const local = watch({
      pullRequestedAt: '2026-03-03T21:00:00.000Z',
      pullProgress: progress({
        detail: 'Fetching chapter 3/12…',
        percent: 28,
        current: 3,
        total: 12,
        updatedAt: '2026-03-03T21:00:10.000Z',
      }),
    })
    const fromBook = watch({
      pullRequestedAt: '2026-03-03T21:00:00.000Z',
      pullProgress: progress({
        stage: 'queued',
        updatedAt: '2026-03-03T21:00:00.000Z',
      }),
    })

    expect(mergeWatchFromBook(local, fromBook)?.pullProgress?.detail).toBe('Fetching chapter 3/12…')
    expect(mergeWatchFromBook(local, fromBook)?.pullProgress?.current).toBe(3)
  })

  it('accepts newer book progress', () => {
    const local = watch({
      pullRequestedAt: '2026-03-03T21:00:00.000Z',
      pullProgress: progress({
        detail: 'Fetching chapter 2/12…',
        current: 2,
        total: 12,
        updatedAt: '2026-03-03T21:00:05.000Z',
      }),
    })
    const fromBook = watch({
      pullRequestedAt: '2026-03-03T21:00:00.000Z',
      pullProgress: progress({
        detail: 'Fetching chapter 4/12…',
        current: 4,
        total: 12,
        updatedAt: '2026-03-03T21:00:12.000Z',
      }),
    })

    expect(mergeWatchFromBook(local, fromBook)?.pullProgress?.current).toBe(4)
  })
})
