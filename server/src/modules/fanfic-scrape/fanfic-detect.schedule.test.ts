import { describe, expect, it } from 'vitest';

import {
  FANFIC_DETECT_CLAIM_BATCH_SIZE,
  FANFIC_DETECT_CLAIM_LEASE_MS,
  FANFIC_LIBRARY_SCAN_TIMEOUT_MS,
  shouldRunFanficDetect,
  weekdayInSystemTz,
} from './fanfic-detect.schedule';

describe('shouldRunFanficDetect', () => {
  it('never runs when off', () => {
    expect(shouldRunFanficDetect('off', new Date('2026-12-06T15:00:00.000Z'))).toBe(false);
  });

  it('always runs for daily', () => {
    expect(shouldRunFanficDetect('daily', new Date('2026-12-06T15:00:00.000Z'))).toBe(true);
    expect(shouldRunFanficDetect('daily', new Date('2026-12-07T15:00:00.000Z'))).toBe(true);
  });

  it('runs weekly only on Sunday in the system timezone', () => {
    // Pick a known UTC Sunday / Monday and compare against weekdayInSystemTz.
    const sundayUtc = new Date('2026-12-06T18:00:00.000Z'); // Sunday
    const mondayUtc = new Date('2026-12-07T18:00:00.000Z'); // Monday
    const sundayLocal = weekdayInSystemTz(sundayUtc);
    const mondayLocal = weekdayInSystemTz(mondayUtc);

    expect(shouldRunFanficDetect('weekly', sundayUtc)).toBe(sundayLocal === 0);
    expect(shouldRunFanficDetect('weekly', mondayUtc)).toBe(mondayLocal === 0);
    expect(sundayLocal === 0 || mondayLocal === 0).toBe(true);
    expect(sundayLocal === mondayLocal).toBe(false);
  });
});

describe('hybrid detect claim constants', () => {
  it('keeps claim batches and leases bounded', () => {
    expect(FANFIC_DETECT_CLAIM_BATCH_SIZE).toBe(50);
    expect(FANFIC_DETECT_CLAIM_LEASE_MS).toBe(5 * 60 * 1000);
    expect(FANFIC_LIBRARY_SCAN_TIMEOUT_MS).toBe(15 * 60 * 1000);
  });
});
