<script setup lang="ts">
import { cn } from '@/lib/utils'
import { onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { LoaderCircle, Telescope } from '@lucide/vue'
import type { Library } from '@bookorbit/types'
import { runLibraryFanficCheck, syncLibraryFanficCheckStatus } from '@/features/fanfic-watch/lib/check-library'
import { useLibraryFanficCheckBusy } from '@/features/fanfic-watch/lib/library-check-progress'
import { outlineButton } from './browse-header'

/**
 * Library header control: Scan FanFics for every Watch+Link book.
 * Nest enqueues + tracks; extension runs light-meta. Flags update-available only;
 * does not Pull or download EPUBs. Busy state follows Nest progress so refresh keeps "Scanning".
 */
const props = defineProps<{
  library: Pick<Library, 'id' | 'name'>
}>()

const { t } = useI18n()
const checking = useLibraryFanficCheckBusy()
let disposed = false

async function resumeIfRunning(libraryId: number) {
  try {
    await syncLibraryFanficCheckStatus(libraryId)
  } catch {
    // Mount resume is best-effort; click path still works.
  }
}

onMounted(() => {
  void resumeIfRunning(props.library.id)
})

onUnmounted(() => {
  disposed = true
})

watch(
  () => props.library.id,
  (libraryId) => {
    if (disposed) return
    void resumeIfRunning(libraryId)
  },
)

async function handleCheck() {
  if (checking.value) return
  try {
    await runLibraryFanficCheck(props.library.id)
  } catch {
    // Toast already shown by runLibraryFanficCheck.
  }
}
</script>

<template>
  <button
    type="button"
    :class="cn(outlineButton, 'relative')"
    :aria-busy="checking || undefined"
    :disabled="checking"
    data-testid="library-fanfic-check-updates"
    @click="handleCheck"
  >
    <LoaderCircle v-if="checking" :size="14" class="text-primary motion-safe:animate-spin" aria-hidden="true" />
    <Telescope v-else :size="14" class="text-muted-foreground" aria-hidden="true" />
    <span>{{ checking ? t('components.browseHeader.fanficCheck.checking') : t('components.browseHeader.fanficCheck.label') }}</span>
  </button>
</template>
