import { Module, forwardRef } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { CustomMetadataModule } from '../custom-metadata/custom-metadata.module';
import { FanficWatchModule } from '../fanfic-watch/fanfic-watch.module';
import { LibraryModule } from '../library/library.module';
import { UploadModule } from '../upload/upload.module';
import { FanficFieldsService } from './fanfic-fields.service';
import { FanficScrapeController } from './fanfic-scrape.controller';
import { FanficScrapeService } from './fanfic-scrape.service';
import { FanficSiteAdapterService } from './fanfic-site-adapter.service';

@Module({
  imports: [CustomMetadataModule, UploadModule, forwardRef(() => BookModule), forwardRef(() => LibraryModule), forwardRef(() => FanficWatchModule)],
  controllers: [FanficScrapeController],
  providers: [FanficSiteAdapterService, FanficFieldsService, FanficScrapeService],
  exports: [FanficScrapeService, FanficFieldsService, FanficSiteAdapterService],
})
export class FanficScrapeModule {}
