import type { FanficDetectInterval } from '../../common/constants/app-settings.constants';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';

/** Batch size for scheduled detect enqueue / claim (bounded memory). */
export const FANFIC_DETECT_BATCH_SIZE = 50;

/** Max watches leased to one extension claim call. */
export const FANFIC_DETECT_CLAIM_BATCH_SIZE = 50;

/** Default lease for a claimed light-meta batch (ms). */
export const FANFIC_DETECT_CLAIM_LEASE_MS = 5 * 60 * 1000;

/** Soft clamp for client-requested leaseSeconds. */
export const FANFIC_DETECT_CLAIM_LEASE_MIN_S = 60;
export const FANFIC_DETECT_CLAIM_LEASE_MAX_S = 15 * 60;

/** Manual library Scan job timeout while waiting on extension report-update. */
export const FANFIC_LIBRARY_SCAN_TIMEOUT_MS = 15 * 60 * 1000;

export function weekdayInSystemTz(now = new Date(), timeZone = SYSTEM_TIME_ZONE): number {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now);
  switch (weekday) {
    case 'Sun':
      return 0;
    case 'Mon':
      return 1;
    case 'Tue':
      return 2;
    case 'Wed':
      return 3;
    case 'Thu':
      return 4;
    case 'Fri':
      return 5;
    case 'Sat':
      return 6;
    default:
      return now.getUTCDay();
  }
}

/**
 * Whether the Nest detect job should run on this tick.
 * - off: never
 * - daily: every cron tick (daily)
 * - weekly: Sundays in the system timezone
 */
export function shouldRunFanficDetect(interval: FanficDetectInterval, now = new Date()): boolean {
  if (interval === 'off') return false;
  if (interval === 'daily') return true;
  return weekdayInSystemTz(now) === 0;
}
