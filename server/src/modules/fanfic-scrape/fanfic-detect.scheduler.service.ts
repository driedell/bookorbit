import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { shouldRunFanficDetect } from './fanfic-detect.schedule';
import { FanficScrapeService } from './fanfic-scrape.service';

@Injectable()
export class FanficDetectSchedulerService {
  private readonly logger = new Logger(FanficDetectSchedulerService.name);
  private running = false;

  constructor(
    private readonly appSettings: AppSettingsService,
    private readonly scrape: FanficScrapeService,
  ) {}

  /** Nest enqueues due watches; paired extensions claim + run browser light-meta. */
  @SystemCron(CronExpression.EVERY_DAY_AT_3AM)
  async runScheduledDetect(): Promise<void> {
    if (this.running) {
      this.logger.warn('[fanfic_scrape.detect_schedule] [fail] reason=already_running - scheduled detect skipped');
      return;
    }

    const interval = await this.appSettings.getFanficDetectInterval();
    if (!shouldRunFanficDetect(interval)) {
      this.logger.log(`[fanfic_scrape.detect_schedule] [end] interval=${interval} ran=false - scheduled detect not due`);
      return;
    }

    this.running = true;
    const event = 'fanfic_scrape.detect_schedule';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] interval=${interval} mode=claim_queue - scheduled fanfic detect enqueue started`);
    try {
      const summary = await this.scrape.runScheduledDetect();
      await this.appSettings.setFanficDetectLastRunAt(new Date());
      this.logger.log(
        `[${event}] [end] interval=${interval} enqueued=${summary.enqueued} durationMs=${Date.now() - startedAt} - scheduled fanfic detect enqueue completed`,
      );
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] interval=${interval} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - scheduled fanfic detect failed`,
      );
    } finally {
      this.running = false;
    }
  }
}
