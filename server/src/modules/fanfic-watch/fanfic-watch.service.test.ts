import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NotificationType } from '@bookorbit/types';

import { FanficWatchService } from './fanfic-watch.service';

describe('FanficWatchService.reportUpdate', () => {
  const user = { id: 1, isSuperuser: true, permissions: [] } as any;
  let repo: {
    findByUserAndBook: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let notifications: { notify: ReturnType<typeof vi.fn> };
  let bookChanges: { notify: ReturnType<typeof vi.fn> };
  let service: FanficWatchService;

  const placement = { bookId: 5, libraryId: 1, organizationMode: 'book_per_folder', title: 'Flirt' };

  beforeEach(() => {
    repo = {
      findByUserAndBook: vi.fn(),
      update: vi.fn((_id: number, values: Record<string, unknown>) =>
        Promise.resolve({
          id: 5,
          userId: 1,
          bookId: 5,
          enabled: true,
          autoPull: false,
          sourceUrl: 'https://archiveofourown.org/works/94638931',
          site: 'ao3',
          baselineChapterCount: null,
          baselineUpdatedAt: null,
          baselineWordCount: null,
          remoteChapterCount: null,
          remoteUpdatedAt: null,
          remoteWordCount: null,
          updateAvailable: false,
          updateAvailableAt: null,
          newContentUnread: false,
          contentDownloadedAt: null,
          lastCheckedAt: null,
          pullRequestedAt: null,
          lastPulledAt: null,
          dismissedRemoteChapterCount: null,
          createdAt: new Date('2026-12-03T00:00:00.000Z'),
          updatedAt: new Date('2026-12-03T00:00:00.000Z'),
          ...values,
        }),
      ),
    };
    notifications = { notify: vi.fn().mockResolvedValue(undefined) };
    bookChanges = { notify: vi.fn() };
    service = new FanficWatchService(repo as any, {} as any, {} as any, notifications as any, {} as any, {} as any, {} as any, bookChanges as any);
    vi.spyOn(service as any, 'requireBook').mockResolvedValue(placement);
  });

  it('seeds baselines on first check and does not flag updateAvailable', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: null,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: null,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
    });

    const watch = await service.reportUpdate(5, user, {
      chapterCount: 20,
      wordCount: 1000,
      updatedAt: '2026-12-01T00:00:00.000Z',
      site: 'ao3',
      unchanged: true,
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        baselineChapterCount: 20,
        baselineWordCount: 1000,
        remoteChapterCount: 20,
      }),
    );
    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('updateAvailable');
    expect(watch.updateAvailable).toBe(false);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('records pull progress while a pull is pending', async () => {
    const pullRequestedAt = new Date('2026-12-03T21:00:00.000Z');
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      pullRequestedAt,
      updateAvailable: true,
    });
    repo.update.mockImplementation(((_id: number, values: Record<string, unknown>) =>
      Promise.resolve({
        id: 5,
        userId: 1,
        bookId: 5,
        enabled: true,
        autoPull: false,
        sourceUrl: 'https://archiveofourown.org/works/94638931',
        site: 'ao3',
        baselineChapterCount: null,
        baselineUpdatedAt: null,
        baselineWordCount: null,
        remoteChapterCount: null,
        remoteUpdatedAt: null,
        remoteWordCount: null,
        updateAvailable: true,
        updateAvailableAt: null,
        lastCheckedAt: null,
        pullRequestedAt,
        lastPulledAt: null,
        dismissedRemoteChapterCount: null,
        pullProgressCurrent: null,
        pullProgressTotal: null,
        pullProgressMode: null,
        createdAt: new Date('2026-12-03T00:00:00.000Z'),
        updatedAt: new Date('2026-12-03T00:00:00.000Z'),
        ...values,
      })) as typeof repo.update);

    const watch = await service.reportPullProgress(5, user, {
      stage: 'scrape',
      detail: 'Fetching chapter 3/12…',
      percent: 28,
      current: 3,
      total: 12,
      mode: 'offscreen',
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        pullProgressStage: 'scrape',
        pullProgressDetail: 'Fetching chapter 3/12…',
        pullProgressPercent: 28,
        pullProgressCurrent: 3,
        pullProgressTotal: 12,
        pullProgressMode: 'offscreen',
      }),
    );
    expect(watch.pullProgress?.stage).toBe('scrape');
    expect(watch.pullProgress?.percent).toBe(28);
    expect(watch.pullProgress?.current).toBe(3);
    expect(watch.pullProgress?.total).toBe(12);
    expect(watch.pullProgress?.mode).toBe('offscreen');
    expect(watch.pullProgress?.updatedAt).toBeTruthy();
  });

  it('clears pullRequestedAt when pull progress reports error', async () => {
    const pullRequestedAt = new Date('2026-12-03T21:00:00.000Z');
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      pullRequestedAt,
      updateAvailable: true,
    });

    const watch = await service.reportPullProgress(5, user, {
      stage: 'error',
      detail: 'AO3 timeout',
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        pullRequestedAt: null,
        pullProgressStage: null,
      }),
    );
    expect(watch.pullRequestedAt).toBeNull();
    expect(watch.pullProgress).toBeNull();
  });

  it('does not treat recovery from a poisoned remote undercount as an advance', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 25,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 8,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
    });

    const watch = await service.reportUpdate(5, user, {
      chapterCount: 25,
      site: 'ao3',
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        remoteChapterCount: 25,
      }),
    );
    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('updateAvailable');
    expect(watch.updateAvailable).toBe(false);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('keeps dismiss quiet for word/date-only reports until chapters rise', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: new Date('2026-11-01T00:00:00.000Z'),
      baselineWordCount: 1000,
      remoteChapterCount: 25,
      dismissedRemoteChapterCount: 25,
      updateAvailable: false,
      updateAvailableAt: null,
      pullRequestedAt: null,
    });

    await service.reportUpdate(5, user, {
      updatedAt: '2026-12-04T00:00:00.000Z',
      wordCount: 1200,
      site: 'ao3',
    });

    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('updateAvailable');
    expect(notifications.notify).not.toHaveBeenCalled();

    await service.reportUpdate(5, user, {
      chapterCount: 25,
      updatedAt: '2026-12-04T00:00:00.000Z',
      site: 'ao3',
    });

    expect(repo.update.mock.calls[1]![1]).not.toHaveProperty('updateAvailable');
    expect(notifications.notify).not.toHaveBeenCalled();

    await service.reportUpdate(5, user, {
      chapterCount: 26,
      site: 'ao3',
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: true,
        remoteChapterCount: 26,
      }),
    );
    expect(notifications.notify).toHaveBeenCalled();
  });

  it('flags updateAvailable even when client sends unchanged=true after a lower baseline', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 25,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
      updateAvailableAt: null,
      newContentUnread: true,
      contentDownloadedAt: new Date('2026-12-02T00:00:00.000Z'),
      pullRequestedAt: null,
    });

    const watch = await service.reportUpdate(5, user, {
      chapterCount: 25,
      site: 'ao3',
      unchanged: true,
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: true,
        newContentUnread: false,
        remoteChapterCount: 25,
      }),
    );
    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('pullRequestedAt');
    expect(watch.updateAvailable).toBe(true);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.FanficNewChapters,
        scope: { kind: 'user', userId: 1 },
      }),
    );
    expect(bookChanges.notify).toHaveBeenCalledExactlyOnceWith({ userId: 1 });
  });

  it('queues pull when autoPull is on and update becomes newly available', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: true,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 20,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
      updateAvailableAt: null,
      pullRequestedAt: null,
    });

    const watch = await service.reportUpdate(5, user, {
      chapterCount: 25,
      site: 'ao3',
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: true,
        remoteChapterCount: 25,
        pullRequestedAt: expect.any(Date),
        pullProgressStage: 'queued',
      }),
    );
    expect(watch.updateAvailable).toBe(true);
    expect(watch.pullRequestedAt).toBeTruthy();
    expect(notifications.notify).toHaveBeenCalled();
  });

  it('does not auto-queue pull when autoPull is off', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 20,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
      updateAvailableAt: null,
      pullRequestedAt: null,
    });

    await service.reportUpdate(5, user, { chapterCount: 25, site: 'ao3' });

    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('pullRequestedAt');
  });

  it('does not auto-queue pull when queueAutoPull is false (library light check)', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: true,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 20,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
      updateAvailableAt: null,
      pullRequestedAt: null,
    });

    const watch = await service.reportUpdate(5, user, { chapterCount: 25, site: 'ao3' }, { queueAutoPull: false });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: true,
        remoteChapterCount: 25,
      }),
    );
    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('pullRequestedAt');
    expect(watch.updateAvailable).toBe(true);
    expect(watch.pullRequestedAt).toBeNull();
  });

  it('catch-up auto-queues pull when updateAvailable is sticky even if remote no longer advances', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: true,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 42,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 42,
      dismissedRemoteChapterCount: null,
      updateAvailable: true,
      updateAvailableAt: new Date('2026-12-09T00:07:55.919Z'),
      pullRequestedAt: null,
    });

    // Not advanced vs baseline, but Update available + autoPull and no pending pull.
    const watch = await service.reportUpdate(5, user, { chapterCount: 42, site: 'ao3', unchanged: true });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        pullRequestedAt: expect.any(Date),
        pullProgressStage: 'queued',
      }),
    );
    expect(watch.pullRequestedAt).toBeTruthy();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('auto-queues pull on re-advance even when updateAvailable was already true', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: true,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 40,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 42,
      dismissedRemoteChapterCount: null,
      updateAvailable: true,
      updateAvailableAt: new Date('2026-12-09T00:07:55.919Z'),
      pullRequestedAt: null,
    });

    const watch = await service.reportUpdate(5, user, { chapterCount: 43, site: 'ao3' });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: true,
        remoteChapterCount: 43,
        pullRequestedAt: expect.any(Date),
      }),
    );
    expect(watch.pullRequestedAt).toBeTruthy();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('does not advance when remote matches baseline', async () => {
    repo.findByUserAndBook.mockResolvedValue({
      id: 5,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 25,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 25,
      dismissedRemoteChapterCount: null,
      updateAvailable: false,
    });

    const watch = await service.reportUpdate(5, user, {
      chapterCount: 25,
      site: 'ao3',
      unchanged: true,
    });

    expect(repo.update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        remoteChapterCount: 25,
      }),
    );
    expect(repo.update.mock.calls[0]![1]).not.toHaveProperty('updateAvailable');
    expect(watch.updateAvailable).toBe(false);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(bookChanges.notify).not.toHaveBeenCalled();
  });

  it('throws when watch is missing', async () => {
    repo.findByUserAndBook.mockResolvedValue(null);
    await expect(service.reportUpdate(5, user, { chapterCount: 25 })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('FanficWatchService.clearNewContentUnread', () => {
  const userId = 1;
  let repo: {
    findByUserAndBook: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let bookChanges: { notify: ReturnType<typeof vi.fn> };
  let service: FanficWatchService;

  beforeEach(() => {
    repo = {
      findByUserAndBook: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: 5, newContentUnread: false }),
    };
    bookChanges = { notify: vi.fn() };
    service = new FanficWatchService(
      repo as any,
      {} as any,
      {} as any,
      { notify: vi.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      bookChanges as any,
    );
  });

  it('clears unread downloaded content and notifies book changes', async () => {
    repo.findByUserAndBook.mockResolvedValue({ id: 5, bookId: 5, userId: 1, newContentUnread: true });
    await expect(service.clearNewContentUnread(userId, 5)).resolves.toBe(true);
    expect(repo.update).toHaveBeenCalledWith(5, { newContentUnread: false });
    expect(bookChanges.notify).toHaveBeenCalledExactlyOnceWith({ userId: 1 });
  });

  it('no-ops when the badge is already clear', async () => {
    repo.findByUserAndBook.mockResolvedValue({ id: 5, bookId: 5, userId: 1, newContentUnread: false });
    await expect(service.clearNewContentUnread(userId, 5)).resolves.toBe(false);
    expect(repo.update).not.toHaveBeenCalled();
    expect(bookChanges.notify).not.toHaveBeenCalled();
  });
});

describe('FanficWatchService.syncWatchesFromLinkChange', () => {
  const user = { id: 1, isSuperuser: true, permissions: [] } as any;
  const placement = { bookId: 28, libraryId: 1, organizationMode: 'book_per_folder', title: 'Book 28' };

  it('flags update-available when Link changes to a different supported URL (does not only re-seed)', async () => {
    const repo = {
      listEnabledForBook: vi.fn().mockResolvedValue([
        {
          id: 9,
          userId: 1,
          bookId: 28,
          enabled: true,
          sourceUrl: 'https://archiveofourown.org/works/58357921',
          site: 'ao3',
          updateAvailable: false,
        },
      ]),
      updateEnabledWatchesForBook: vi.fn().mockResolvedValue([]),
      findByUserAndBook: vi.fn(),
      update: vi.fn(),
    };
    const notifications = { notify: vi.fn().mockResolvedValue(undefined) };
    const bookChanges = { notify: vi.fn() };
    const service = new FanficWatchService(
      repo as any,
      {} as any,
      {} as any,
      notifications as any,
      {} as any,
      {} as any,
      {} as any,
      bookChanges as any,
    );
    vi.spyOn(service as any, 'requireBook').mockResolvedValue(placement);
    vi.spyOn(service as any, 'resolveLinkUrl').mockResolvedValue('https://archiveofourown.org/works/94638931/chapters/1');

    const result = await service.syncWatchesFromLinkChange(28, user);

    expect(result).toEqual({ changed: true, sourceUrl: 'https://archiveofourown.org/works/94638931' });
    expect(repo.updateEnabledWatchesForBook).toHaveBeenCalledWith(
      28,
      expect.objectContaining({
        sourceUrl: 'https://archiveofourown.org/works/94638931',
        site: 'ao3',
        updateAvailable: true,
        newContentUnread: false,
        dismissedRemoteChapterCount: null,
      }),
    );
    // Must set updateAvailable explicitly — not leave baselines null for a silent re-seed.
    expect(repo.updateEnabledWatchesForBook.mock.calls[0]![1]).not.toHaveProperty('baselineChapterCount');
    expect(notifications.notify).toHaveBeenCalledOnce();
    expect(bookChanges.notify).toHaveBeenCalledWith({ userId: 1 });
  });

  it('no-ops when the canonical Link URL is unchanged', async () => {
    const repo = {
      listEnabledForBook: vi.fn().mockResolvedValue([
        {
          id: 9,
          userId: 1,
          bookId: 28,
          enabled: true,
          sourceUrl: 'https://archiveofourown.org/works/94638931',
          site: 'ao3',
          updateAvailable: false,
        },
      ]),
      updateEnabledWatchesForBook: vi.fn(),
    };
    const service = new FanficWatchService(repo as any, {} as any, {} as any, { notify: vi.fn() } as any, {} as any, {} as any, {} as any);
    vi.spyOn(service as any, 'requireBook').mockResolvedValue(placement);
    vi.spyOn(service as any, 'resolveLinkUrl').mockResolvedValue('https://archiveofourown.org/works/94638931?view_adult=true');

    const result = await service.syncWatchesFromLinkChange(28, user);

    expect(result.changed).toBe(false);
    expect(repo.updateEnabledWatchesForBook).not.toHaveBeenCalled();
  });

  it('resolveLiveSourceUrl updates a stale watch.sourceUrl from Link', async () => {
    const repo = {
      findByUserAndBook: vi.fn().mockResolvedValue({
        id: 9,
        userId: 1,
        bookId: 28,
        enabled: true,
        sourceUrl: 'https://archiveofourown.org/works/58357921',
        site: 'ao3',
      }),
      update: vi.fn().mockResolvedValue({}),
    };
    const service = new FanficWatchService(repo as any, {} as any, {} as any, { notify: vi.fn() } as any, {} as any, {} as any, {} as any);
    vi.spyOn(service as any, 'requireBook').mockResolvedValue(placement);
    vi.spyOn(service as any, 'resolveLinkUrl').mockResolvedValue('https://archiveofourown.org/works/94638931');

    const url = await service.resolveLiveSourceUrl(28, user);

    expect(url).toBe('https://archiveofourown.org/works/94638931');
    expect(repo.update).toHaveBeenCalledWith(9, expect.objectContaining({ sourceUrl: 'https://archiveofourown.org/works/94638931', site: 'ao3' }));
  });
});

describe('FanficWatchService.upsert baselines', () => {
  it('rejects book_per_file when enabling', async () => {
    const repo = { findByUserAndBook: vi.fn(), update: vi.fn(), insert: vi.fn() };
    const service = new FanficWatchService(repo as any, {} as any, {} as any, { notify: vi.fn() } as any, {} as any);
    vi.spyOn(service as any, 'requireBook').mockResolvedValue({
      bookId: 5,
      libraryId: 1,
      organizationMode: 'book_per_file',
      title: 'Flirt',
    });

    await expect(service.upsert(5, { id: 1 } as any, { enabled: true })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('FanficWatchService.replaceEpub shared watchers', () => {
  const user = { id: 1, isSuperuser: true, permissions: [] } as any;

  it('fans out baseline and badge updates to every enabled watcher', async () => {
    const requesterWatch = {
      id: 10,
      userId: 1,
      bookId: 5,
      enabled: true,
      autoPull: false,
      sourceUrl: 'https://archiveofourown.org/works/94638931',
      site: 'ao3',
      baselineChapterCount: 20,
      baselineUpdatedAt: null,
      baselineWordCount: null,
      remoteChapterCount: 25,
      remoteUpdatedAt: null,
      remoteWordCount: null,
      updateAvailable: true,
      updateAvailableAt: new Date('2026-12-03T00:00:00.000Z'),
      newContentUnread: false,
      contentDownloadedAt: null,
      dismissedRemoteChapterCount: null,
      lastCheckedAt: null,
      pullRequestedAt: new Date('2026-12-03T21:00:00.000Z'),
      lastPulledAt: null,
      pullProgressStage: 'upload',
      pullProgressDetail: null,
      pullProgressPercent: null,
      pullProgressCurrent: null,
      pullProgressTotal: null,
      pullProgressMode: null,
      pullProgressAt: null,
      createdAt: new Date('2026-12-03T00:00:00.000Z'),
      updatedAt: new Date('2026-12-03T00:00:00.000Z'),
    };
    const otherWatch = { ...requesterWatch, id: 11, userId: 2, pullRequestedAt: null, pullProgressStage: null };

    const repo = {
      findByUserAndBook: vi.fn().mockResolvedValue(requesterWatch),
      findEpubFile: vi.fn().mockResolvedValue({ id: 99, absolutePath: '/books/flirt.epub', format: 'epub', role: 'primary' }),
      findProgressForFile: vi.fn().mockResolvedValue([]),
      clearLocatorsAndSetPercentage: vi.fn().mockResolvedValue(undefined),
      updateEnabledWatchesForBook: vi.fn().mockImplementation((_bookId: number, values: Record<string, unknown>) =>
        Promise.resolve([
          { ...requesterWatch, ...values, userId: 1, id: 10 },
          { ...otherWatch, ...values, userId: 2, id: 11 },
        ]),
      ),
      update: vi.fn(),
    };
    const bookChanges = { notify: vi.fn() };
    const generatedFiles = {
      replaceFile: vi.fn().mockResolvedValue({ fileId: 99 }),
    };
    const appSettings = { getMaxUploadSizeMb: vi.fn().mockResolvedValue(100) };
    const moduleRef = { get: vi.fn().mockReturnValue({ invalidateCache: vi.fn() }) };

    const { Readable } = await import('node:stream');
    const service = new FanficWatchService(
      repo as any,
      {} as any,
      {} as any,
      { notify: vi.fn() } as any,
      generatedFiles as any,
      appSettings as any,
      moduleRef as any,
      bookChanges as any,
    );
    vi.spyOn(service as any, 'requireBook').mockResolvedValue({
      bookId: 5,
      libraryId: 1,
      organizationMode: 'book_per_folder',
      primaryFileId: 99,
      readOnly: false,
      title: 'Flirt',
    });

    const result = await service.replaceEpub(5, user, 'flirt.epub', Readable.from(Buffer.from('PK')), {
      chapterCount: 25,
      wordCount: 2000,
      site: 'ao3',
    });

    expect(repo.updateEnabledWatchesForBook).toHaveBeenCalledWith(
      5,
      expect.objectContaining({
        updateAvailable: false,
        newContentUnread: true,
        baselineChapterCount: 25,
        remoteChapterCount: 25,
        pullRequestedAt: null,
      }),
    );
    expect(bookChanges.notify).toHaveBeenCalledWith({ userId: 1 });
    expect(bookChanges.notify).toHaveBeenCalledWith({ userId: 2 });
    expect(result.watch.updateAvailable).toBe(false);
    expect(result.watch.newContentUnread).toBe(true);
  });
});
