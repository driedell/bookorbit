import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { Permission } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryAccess } from '../../common/decorators/require-library-access.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ResolvesMergedBook } from '../../common/decorators/resolves-merged-book.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ASSISTED_IMPORT_BODY_LIMIT_BYTES, AssistedFanficImportDto } from './dto/assisted-import.dto';
import { ASSISTED_LIGHT_META_BODY_LIMIT_BYTES, AssistedLightMetaDto } from './dto/assisted-light-meta.dto';
import { ClaimFanficDetectDto } from './dto/claim-fanfic-detect.dto';
import { CompleteFanficDetectDto } from './dto/complete-fanfic-detect.dto';
import { ImportFromLinkDto } from './dto/import-from-link.dto';
import { ProgressFanficDetectDto } from './dto/progress-fanfic-detect.dto';
import { FanficScrapeService } from './fanfic-scrape.service';

@Controller()
export class FanficScrapeController {
  constructor(private readonly scrape: FanficScrapeService) {}

  @Post('libraries/:libraryId/fanfic-import')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(Permission.LibraryUpload)
  @RequireLibraryAccess('editor')
  importFromLink(@Param('libraryId', ParseIntPipe) libraryId: number, @Body() dto: ImportFromLinkDto, @CurrentUser() user: RequestUser) {
    return this.scrape.importFromLink(libraryId, dto, user);
  }

  /**
   * Browser-assisted FFN import after Nest hits Cloudflare.
   * Extension posts chapter HTML; Nest builds EPUB + ensure fields + Watch.
   */
  @Post('libraries/:libraryId/fanfic-import/assisted')
  @HttpCode(HttpStatus.OK)
  @RouteConfig({ bodyLimit: ASSISTED_IMPORT_BODY_LIMIT_BYTES })
  @RequirePermission(Permission.LibraryUpload)
  @RequireLibraryAccess('editor')
  importAssisted(@Param('libraryId', ParseIntPipe) libraryId: number, @Body() dto: AssistedFanficImportDto, @CurrentUser() user: RequestUser) {
    return this.scrape.importAssisted(libraryId, dto, user);
  }

  @ResolvesMergedBook({ params: ['bookId'] })
  @Post('books/:bookId/fanfic-watch/check')
  @HttpCode(HttpStatus.OK)
  checkNow(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser) {
    return this.scrape.checkNow(bookId, user);
  }

  /**
   * Legacy AO3 browser-assisted light-meta (Nest-first Scan era).
   * Hybrid Scan uses extension FANFIC_SCAN + report-update instead; endpoint kept for older clients.
   */
  @ResolvesMergedBook({ params: ['bookId'] })
  @Post('books/:bookId/fanfic-watch/assisted-light-meta')
  @HttpCode(HttpStatus.OK)
  @RouteConfig({ bodyLimit: ASSISTED_LIGHT_META_BODY_LIMIT_BYTES })
  assistedLightMeta(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: AssistedLightMetaDto, @CurrentUser() user: RequestUser) {
    return this.scrape.reportAssistedLightMeta(bookId, dto, user);
  }

  @Get('libraries/:libraryId/fanfic-watch/check')
  @RequireLibraryAccess('viewer')
  getLibraryCheck(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser) {
    return this.scrape.getLibraryCheckStatus(libraryId, user);
  }

  @Post('libraries/:libraryId/fanfic-watch/check')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireLibraryAccess('viewer')
  startLibraryCheck(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser) {
    return this.scrape.startLibraryCheck(libraryId, user);
  }

  /** Extension claims a leased batch of deferred light-meta checks. */
  @Post('fanfic-detect/claim')
  @HttpCode(HttpStatus.OK)
  claimDetect(@Body() dto: ClaimFanficDetectDto, @CurrentUser() user: RequestUser) {
    return this.scrape.claimDetectBatch(user, dto);
  }

  /** Optional ack when light-meta failed without report-update (success is usually report-update). */
  @Post('fanfic-detect/complete')
  @HttpCode(HttpStatus.OK)
  completeDetect(@Body() dto: CompleteFanficDetectDto, @CurrentUser() user: RequestUser) {
    return this.scrape.completeDetectClaim(user, dto);
  }

  /** Optional Checking progress while the extension runs Scan / claim work. */
  @Post('fanfic-detect/progress')
  @HttpCode(HttpStatus.OK)
  progressDetect(@Body() dto: ProgressFanficDetectDto, @CurrentUser() user: RequestUser) {
    return this.scrape.applyDetectProgress(user, dto);
  }
}
