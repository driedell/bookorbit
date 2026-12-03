import { describe, expect, it } from 'vitest'
import { pullProgressStageKey } from '../useFanficWatch'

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
