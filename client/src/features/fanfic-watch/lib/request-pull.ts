import type { FanficWatch } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'
import { nudgeFanficUpdateBadgeRefresh } from '../composables/useFanficUpdateBadgeRefresh'
import { wakeExtensionPullUpdate } from './extension-bridge'

/**
 * Queue a Pull on the server, then quietly wake the extension (FANFIC_PULL_UPDATE).
 * Fire-and-forget wake: progress continues via pull-progress + Details poll.
 */
export async function requestFanficPull(bookId: number): Promise<FanficWatch> {
  const result = await apiJson<{ watch: FanficWatch }>(`/api/v1/books/${bookId}/fanfic-watch/pull`, { method: 'POST' }, 'fanficWatch.pullFailed')
  wakeExtensionPullUpdate({
    bookId,
    linkUrl: result.watch.sourceUrl,
    libraryId: result.watch.libraryId,
  })
  // Library badges clear when replace finishes; nudge starts the faster poll cadence.
  nudgeFanficUpdateBadgeRefresh()
  return result.watch
}
