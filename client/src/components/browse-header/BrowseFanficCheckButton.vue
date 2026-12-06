<script setup lang="ts">
import { cn } from '@/lib/utils'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LoaderCircle, Telescope } from '@lucide/vue'
import type { Library } from '@bookorbit/types'
import { runLibraryFanficCheck } from '@/features/fanfic-watch/lib/check-library'
import { outlineButton } from './browse-header'

/**
 * Library header control: Nest light-meta detect for every Watch+Link book.
 * Flags update-available only; does not Pull or download EPUBs.
 */
const props = defineProps<{
  library: Pick<Library, 'id' | 'name'>
}>()

const { t } = useI18n()
const checking = ref(false)

async function handleCheck() {
  if (checking.value) return
  checking.value = true
  try {
    await runLibraryFanficCheck(props.library.id)
  } catch {
    // Toast already shown by runLibraryFanficCheck.
  } finally {
    checking.value = false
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
