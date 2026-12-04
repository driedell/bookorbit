<script setup lang="ts">
import { Bell } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

withDefaults(
  defineProps<{
    /** Softer chip for list/table rows (matches missing-badge density). */
    soft?: boolean
  }>(),
  { soft: false },
)

const { t } = useI18n()
</script>

<template>
  <span
    data-testid="fanfic-new-chapters-badge"
    class="inline-flex items-center gap-1 font-semibold uppercase tracking-widest rounded-xs shrink-0"
    :class="
      soft ? 'text-[10px] tracking-wider px-1.5 py-0.5 bg-primary/15 text-primary' : 'text-[9px] px-1.5 py-0.5 bg-primary/95 text-primary-foreground'
    "
  >
    <Bell class="size-2.5 shrink-0" aria-hidden="true" />
    {{ t('fanficWatch.badge') }}
  </span>
</template>
