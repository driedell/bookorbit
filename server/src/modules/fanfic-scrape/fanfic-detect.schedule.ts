import type { FanficDetectInterval } from '../../common/constants/app-settings.constants';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';

/** Batch size for scheduled detect (bounded memory / egress). */
export const FANFIC_DETECT_BATCH_SIZE = 50;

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
