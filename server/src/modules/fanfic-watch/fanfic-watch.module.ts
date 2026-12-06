import { Module, forwardRef } from '@nestjs/common';

import { AppSettingsModule } from '../app-settings/app-settings.module';
import { CustomMetadataModule } from '../custom-metadata/custom-metadata.module';
import { FanficScrapeModule } from '../fanfic-scrape/fanfic-scrape.module';
import { LibraryModule } from '../library/library.module';
import { NotificationModule } from '../notification/notification.module';
import { UploadModule } from '../upload/upload.module';
import { FanficWatchController } from './fanfic-watch.controller';
import { FanficWatchRepository } from './fanfic-watch.repository';
import { FanficWatchService } from './fanfic-watch.service';

@Module({
  imports: [
    forwardRef(() => LibraryModule),
    CustomMetadataModule,
    NotificationModule,
    UploadModule,
    AppSettingsModule,
    forwardRef(() => FanficScrapeModule),
  ],
  controllers: [FanficWatchController],
  providers: [FanficWatchService, FanficWatchRepository],
  exports: [FanficWatchService],
})
export class FanficWatchModule {}
