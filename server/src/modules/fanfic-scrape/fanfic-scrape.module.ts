import { Module, forwardRef } from '@nestjs/common';

import { AppSettingsModule } from '../app-settings/app-settings.module';
import { BookModule } from '../book/book.module';
import { CustomMetadataModule } from '../custom-metadata/custom-metadata.module';
import { FanficWatchModule } from '../fanfic-watch/fanfic-watch.module';
import { LibraryModule } from '../library/library.module';
import { UploadModule } from '../upload/upload.module';
import { FanficDetectQueueRepository } from './fanfic-detect-queue.repository';
import { FanficDetectSchedulerService } from './fanfic-detect.scheduler.service';
import { FanficFieldsService } from './fanfic-fields.service';
import { FanficScrapeController } from './fanfic-scrape.controller';
import { FanficScrapeService } from './fanfic-scrape.service';
import { FanficSiteAdapterService } from './fanfic-site-adapter.service';
import { FicHubClient } from './fichub/fichub.client';

@Module({
  imports: [
    AppSettingsModule,
    CustomMetadataModule,
    UploadModule,
    forwardRef(() => BookModule),
    forwardRef(() => LibraryModule),
    forwardRef(() => FanficWatchModule),
  ],
  controllers: [FanficScrapeController],
  providers: [
    FicHubClient,
    FanficSiteAdapterService,
    FanficFieldsService,
    FanficDetectQueueRepository,
    FanficScrapeService,
    FanficDetectSchedulerService,
  ],
  exports: [FanficScrapeService, FanficFieldsService, FanficSiteAdapterService],
})
export class FanficScrapeModule {}
