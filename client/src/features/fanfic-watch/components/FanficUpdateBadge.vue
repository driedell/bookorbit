<script setup lang="ts">
import { computed } from 'vue'
import { Bell, BookOpenCheck } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    /** Softer chip for list/table rows (matches missing-badge density). */
    soft?: boolean
    /** Update available (source ahead) vs new content downloaded (ready to read). */
    kind?: 'update' | 'downloaded'
  }>(),
  { soft: false, kind: 'update' },
)

const { t } = useI18n()

const label = computed(() => (props.kind === 'downloaded' ? t('fanficWatch.badgeDownloaded') : t('fanficWatch.badge')))
const testId = computed(() => (props.kind === 'downloaded' ? 'fanfic-downloaded-badge' : 'fanfic-new-chapters-badge'))
/** Ready uses --info (not muted --accent) so List/Table chips read as clearly as Update. */
const softClass = computed(() =>
  props.kind === 'downloaded'
    ? 'text-[10px] tracking-wider px-1.5 py-0.5 bg-info/15 text-info'
    : 'text-[10px] tracking-wider px-1.5 py-0.5 bg-primary/15 text-primary',
)
const solidClass = computed(() =>
  props.kind === 'downloaded'
    ? 'text-[9px] px-1.5 py-0.5 bg-info/95 text-info-foreground'
    : 'text-[9px] px-1.5 py-0.5 bg-primary/95 text-primary-foreground',
)
</script>

<template>
  <span
    :data-testid="testId"
    class="inline-flex items-center gap-1 font-semibold uppercase tracking-widest rounded-xs shrink-0"
    :class="soft ? softClass : solidClass"
  >
    <BookOpenCheck v-if="kind === 'downloaded'" class="size-2.5 shrink-0" aria-hidden="true" />
    <Bell v-else class="size-2.5 shrink-0" aria-hidden="true" />
    {{ label }}
  </span>
</template>
