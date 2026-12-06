<script setup lang="ts">
import { computed } from 'vue'
import { Bell, BookOpenCheck, LoaderCircle } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    /** Softer chip for list/table rows (matches missing-badge density). */
    soft?: boolean
    /** Checking (library light-check), update available, or new content downloaded. */
    kind?: 'checking' | 'update' | 'downloaded'
  }>(),
  { soft: false, kind: 'update' },
)

const { t } = useI18n()

const label = computed(() => {
  if (props.kind === 'checking') return t('fanficWatch.badgeChecking')
  if (props.kind === 'downloaded') return t('fanficWatch.badgeDownloaded')
  return t('fanficWatch.badge')
})
const testId = computed(() => {
  if (props.kind === 'checking') return 'fanfic-checking-badge'
  if (props.kind === 'downloaded') return 'fanfic-downloaded-badge'
  return 'fanfic-new-chapters-badge'
})
/** Ready uses --info (not muted --accent) so List/Table chips read as clearly as Update. */
const softClass = computed(() => {
  if (props.kind === 'checking') return 'text-[10px] tracking-wider px-1.5 py-0.5 bg-muted text-muted-foreground'
  if (props.kind === 'downloaded') return 'text-[10px] tracking-wider px-1.5 py-0.5 bg-info/15 text-info'
  return 'text-[10px] tracking-wider px-1.5 py-0.5 bg-primary/15 text-primary'
})
const solidClass = computed(() => {
  if (props.kind === 'checking') return 'text-[9px] px-1.5 py-0.5 bg-muted/90 text-muted-foreground'
  if (props.kind === 'downloaded') return 'text-[9px] px-1.5 py-0.5 bg-info/95 text-info-foreground'
  return 'text-[9px] px-1.5 py-0.5 bg-primary/95 text-primary-foreground'
})
</script>

<template>
  <span
    :data-testid="testId"
    class="inline-flex items-center gap-1 font-semibold uppercase tracking-widest rounded-xs shrink-0"
    :class="soft ? softClass : solidClass"
  >
    <LoaderCircle v-if="kind === 'checking'" class="size-2.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
    <BookOpenCheck v-else-if="kind === 'downloaded'" class="size-2.5 shrink-0" aria-hidden="true" />
    <Bell v-else class="size-2.5 shrink-0" aria-hidden="true" />
    {{ label }}
  </span>
</template>
