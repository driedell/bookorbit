<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Download, EyeOff, ExternalLink, Loader2, RefreshCw } from '@lucide/vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

const props = withDefaults(
  defineProps<{
    bookId: number
    linkUrl: string | null
    canWatch: boolean
    enabled: boolean
    autoPull: boolean
    updateAvailable: boolean
    newContentUnread?: boolean
    pullUnsupported: boolean
    pullPending: boolean
    pullBusy?: boolean
    pullProgressStage?: string | null
    pullProgressDetail?: string | null
    pullProgressPercent?: number | null
    pullProgressCurrent?: number | null
    pullProgressTotal?: number | null
    saving: boolean
    pulling: boolean
    checking?: boolean
    dismissing: boolean
    idSuffix?: string
    /** Format-row Link chip vs stacked controls above Story Guide. */
    layout?: 'inline' | 'stack'
    showLink?: boolean
    showControls?: boolean
  }>(),
  {
    layout: 'inline',
    showLink: true,
    showControls: true,
  },
)

const emit = defineEmits<{
  toggle: [enabled: boolean]
  toggleAutoPull: [autoPull: boolean]
  pull: []
  check: []
  dismiss: []
}>()

const { t } = useI18n()
const watchId = computed(() => `fanfic-watch-${props.bookId}${props.idSuffix ? `-${props.idSuffix}` : ''}`)
const autoPullId = computed(() => `fanfic-auto-pull-${props.bookId}${props.idSuffix ? `-${props.idSuffix}` : ''}`)
const busy = computed(() => props.pullBusy ?? (props.pulling || props.pullPending))
const showPullActions = computed(() => props.enabled && (props.updateAvailable || props.pullPending || props.pulling))
const showLinkChip = computed(() => props.showLink && Boolean(props.linkUrl))
const showControlBlock = computed(() => props.showControls)

const hasChapterCounts = computed(
  () => typeof props.pullProgressCurrent === 'number' && typeof props.pullProgressTotal === 'number' && props.pullProgressTotal > 0,
)

const hasPercent = computed(() => typeof props.pullProgressPercent === 'number')

const fillPercent = computed(() => {
  if (hasPercent.value) return Math.min(100, Math.max(0, props.pullProgressPercent as number))
  if (hasChapterCounts.value) {
    return Math.min(100, Math.max(0, Math.round(((props.pullProgressCurrent as number) / (props.pullProgressTotal as number)) * 100)))
  }
  return null
})

const determinate = computed(() => fillPercent.value != null)
const pullButtonLabel = computed(() => (busy.value ? t('fanficWatch.pulling') : t('fanficWatch.pullUpdate')))
const pullButtonStyle = computed(() => {
  if (!busy.value) return undefined
  if (determinate.value) {
    const pct = fillPercent.value as number
    return {
      backgroundImage: `linear-gradient(to right, var(--primary) ${pct}%, color-mix(in oklch, var(--primary) 22%, transparent) ${pct}%)`,
    }
  }
  return undefined
})
const rootClass = computed(() => (props.layout === 'stack' ? 'flex w-full flex-col items-stretch gap-2' : 'contents'))

function handleToggleWatch(next: boolean) {
  emit('toggle', next)
}

function handleToggleAutoPull(next: boolean) {
  emit('toggleAutoPull', next)
}

function handlePullUpdate() {
  emit('pull')
}

function handleCheckNow() {
  emit('check')
}

function handleDismiss() {
  emit('dismiss')
}
</script>

<template>
  <div v-if="canWatch && (showLinkChip || showControlBlock)" :class="rootClass" data-testid="fanfic-watch-panel">
    <a
      v-if="showLinkChip"
      :href="linkUrl!"
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex h-6 min-w-0 max-w-[12rem] items-center gap-1 rounded-md border border-border px-2 text-xs text-primary transition-colors hover:bg-muted/60"
      :title="linkUrl!"
      data-testid="fanfic-watch-link"
    >
      <ExternalLink class="size-3.5 shrink-0" aria-hidden="true" />
      <span class="truncate">{{ t('fanficWatch.linkLabel') }}</span>
    </a>

    <template v-if="showControlBlock">
      <div class="flex w-full flex-col items-start gap-2" data-testid="fanfic-watch-toggles">
        <div class="flex items-center gap-2">
          <ToggleSwitch :id="watchId" :model-value="enabled" :disabled="saving || pullUnsupported || busy" @update:model-value="handleToggleWatch" />
          <label :for="watchId" class="text-xs text-foreground">{{ t('fanficWatch.watch') }}</label>
        </div>
        <div v-if="enabled" class="flex items-center gap-2" data-testid="fanfic-auto-pull">
          <ToggleSwitch
            :id="autoPullId"
            :model-value="autoPull"
            :disabled="saving || pullUnsupported || busy"
            @update:model-value="handleToggleAutoPull"
          />
          <label :for="autoPullId" class="text-xs text-foreground">{{ t('fanficWatch.autoPull') }}</label>
        </div>
        <button
          v-if="enabled && !pullUnsupported"
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs hover:bg-muted disabled:opacity-50"
          :disabled="saving || busy || checking"
          data-testid="fanfic-check-now"
          @click="handleCheckNow"
        >
          <Loader2 v-if="checking" class="size-3.5 animate-spin" aria-hidden="true" />
          <RefreshCw v-else class="size-3.5" aria-hidden="true" />
          {{ checking ? t('fanficWatch.checking') : t('fanficWatch.checkNow') }}
        </button>
      </div>

      <p v-if="pullUnsupported" class="text-xs text-amber-600 dark:text-amber-400">
        {{ t('fanficWatch.bookPerFileWarning') }}
      </p>

      <p v-else-if="enabled && updateAvailable" class="text-xs text-primary" data-testid="fanfic-watch-update-available">
        {{ t('fanficWatch.newChapters') }}
      </p>
      <p v-else-if="enabled && newContentUnread" class="text-xs text-info" data-testid="fanfic-watch-downloaded-ready">
        {{ t('fanficWatch.newContentDownloaded') }}
      </p>

      <div v-if="showPullActions" class="flex w-full flex-wrap items-center justify-start gap-2" data-testid="fanfic-watch-pull-actions">
        <button
          type="button"
          class="relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-md px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
          :class="
            busy
              ? determinate
                ? 'bg-transparent hover:opacity-95'
                : 'fanfic-pull-button-indeterminate hover:opacity-95'
              : 'bg-primary hover:bg-primary/90'
          "
          :style="pullButtonStyle"
          :disabled="busy || pullUnsupported"
          :aria-busy="busy"
          :aria-valuemin="busy ? 0 : undefined"
          :aria-valuemax="busy ? 100 : undefined"
          :aria-valuenow="busy && determinate ? (fillPercent ?? undefined) : undefined"
          :role="busy ? 'progressbar' : undefined"
          data-testid="fanfic-pull-update"
          @click="handlePullUpdate"
        >
          <Loader2 v-if="busy" class="relative z-10 size-3.5 animate-spin" aria-hidden="true" />
          <Download v-else class="relative z-10 size-3.5" aria-hidden="true" />
          <span class="relative z-10">{{ pullButtonLabel }}</span>
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs hover:bg-muted disabled:opacity-50"
          :disabled="dismissing"
          data-testid="fanfic-dismiss-update"
          @click="handleDismiss"
        >
          <EyeOff class="size-3.5" aria-hidden="true" />
          {{ t('fanficWatch.dismiss') }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
@keyframes fanfic-pull-button-indeterminate {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -100% 0;
  }
}

.fanfic-pull-button-indeterminate {
  background-image: linear-gradient(
    90deg,
    color-mix(in oklch, var(--primary) 22%, transparent) 0%,
    var(--primary) 40%,
    color-mix(in oklch, var(--primary) 22%, transparent) 80%
  );
  background-size: 200% 100%;
  animation: fanfic-pull-button-indeterminate 1.2s ease-in-out infinite;
}
</style>
