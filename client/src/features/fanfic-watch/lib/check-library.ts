import { ApiError, apiJson } from '@/lib/api-json'
import { nudgeFanficUpdateBadgeRefresh } from '../composables/useFanficUpdateBadgeRefresh'
import { i18n } from '@/i18n'
import { toast } from 'vue-sonner'

export type LibraryFanficCheckResult = {
  libraryId: number
  total: number
  checked: number
  updatesFound: number
  failed: number
}

/** Nest light-meta check for every Watch+Link book in a library; toast + badge nudge. */
export async function runLibraryFanficCheck(libraryId: number): Promise<LibraryFanficCheckResult> {
  const t = i18n.global.t
  try {
    const result = await apiJson<LibraryFanficCheckResult>(
      `/api/v1/libraries/${libraryId}/fanfic-watch/check`,
      { method: 'POST' },
      'components.browseHeader.fanficCheck.failed',
    )
    nudgeFanficUpdateBadgeRefresh()
    if (result.total === 0) {
      toast.message(t('components.browseHeader.fanficCheck.none'))
      return result
    }
    if (result.failed > 0 && result.checked === 0) {
      toast.error(t('components.browseHeader.fanficCheck.allFailed', { failed: result.failed }))
      return result
    }
    const toastKey = result.failed > 0 ? 'components.browseHeader.fanficCheck.doneWithFailures' : 'components.browseHeader.fanficCheck.done'
    toast.success(
      t(toastKey, {
        checked: result.checked,
        updates: result.updatesFound,
        failed: result.failed,
      }),
    )
    return result
  } catch (err) {
    const serverMsg =
      err instanceof ApiError && err.serverMessage && !/^internal server error$/i.test(err.serverMessage.trim()) ? err.serverMessage.trim() : null
    toast.error(serverMsg || (err instanceof Error ? err.message : t('components.browseHeader.fanficCheck.failed')))
    throw err
  }
}
