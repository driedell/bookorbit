<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bell, Download, EyeOff, ExternalLink, Loader2 } from '@lucide/vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

const props = defineProps<{
  bookId: number
  linkUrl: string | null
  canWatch: boolean
  enabled: boolean
  updateAvailable: boolean
  pullUnsupported: boolean
  pullPending: boolean
  pullBusy?: boolean
  pullProgressStage?: string | null
  pullProgressDetail?: string | null
  pullProgressPercent?: number | null
  saving: boolean
  pulling: boolean
  dismissing: boolean
  idSuffix?: string
}>()

const emit = defineEmits<{
  toggle: [enabled: boolean]
  pull: []
  dismiss: []
}>()

const { t } = useI18n()
const watchId = computed(() => `fanfic-watch-${props.bookId}${props.idSuffix ? `-${props.idSuffix}` : ''}`)
const busy = computed(() => props.pullBusy ?? (props.pulling || props.pullPending))
const showProgress = computed(() => props.pulling || props.pullPending)
const hasPercent = computed(() => typeof props.pullProgressPercent === 'number')
const barWidth = computed(() => (hasPercent.value ? `${props.pullProgressPercent}%` : undefined))

const progressLabel = computed(() => {
  if (props.pullProgressDetail) return props.pullProgressDetail
  if (props.pulling && !props.pullPending) return t('fanficWatch.pullProgress.requesting')
  const stage = props.pullProgressStage
  switch (stage) {
    case 'opening':
    case 'tab':
      return t('fanficWatch.pullProgress.opening')
    case 'scrape':
    case 'scraping':
      return t('fanficWatch.pullProgress.scrape')
    case 'epub':
    case 'building':
      return t('fanficWatch.pullProgress.epub')
    case 'upload':
      return t('fanficWatch.pullProgress.upload')
    case 'metadata':
    case 'finishing':
      return t('fanficWatch.pullProgress.metadata')
    case 'error':
    case 'fail':
      return t('fanficWatch.pullProgress.error')
    case 'done':
      return t('fanficWatch.pullProgress.done')
    case 'queued':
    case 'waiting':
    default:
      return t('fanficWatch.pullProgress.queued')
  }
})

function handleToggleWatch(next: boolean) {
  emit('toggle', next)
}

function handlePullUpdate() {
  emit('pull')
}

function handleDismiss() {
  emit('dismiss')
}
</script>

<template>
  <div v-if="canWatch" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5" data-testid="fanfic-watch-panel">
    <a
      v-if="linkUrl"
      :href="linkUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex h-6 min-w-0 max-w-[12rem] items-center gap-1 rounded-md border border-border px-2 text-xs text-primary transition-colors hover:bg-muted/60"
      :title="linkUrl"
      data-testid="fanfic-watch-link"
    >
      <ExternalLink class="size-3.5 shrink-0" aria-hidden="true" />
      <span class="truncate">{{ t('fanficWatch.linkLabel') }}</span>
    </a>
    <div class="flex items-center gap-1.5 shrink-0">
      <ToggleSwitch :id="watchId" :model-value="enabled" :disabled="saving || pullUnsupported || busy" @update:model-value="handleToggleWatch" />
      <label :for="watchId" class="text-xs text-foreground">{{ t('fanficWatch.watch') }}</label>
    </div>

    <p v-if="pullUnsupported" class="basis-full text-xs text-amber-600 dark:text-amber-400">
      {{ t('fanficWatch.bookPerFileWarning') }}
    </p>

    <div
      v-if="enabled && (updateAvailable || pullPending)"
      class="basis-full flex w-full flex-col gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
      data-testid="fanfic-watch-update-banner"
    >
      <div class="flex w-full flex-wrap items-center gap-2">
        <Bell class="size-4 text-primary shrink-0" aria-hidden="true" />
        <span class="text-sm text-foreground flex-1 min-w-[12rem]">
          {{ pullPending ? t('fanficWatch.pullInProgress') : t('fanficWatch.newChapters') }}
        </span>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          :disabled="busy || pullUnsupported"
          :aria-busy="busy"
          data-testid="fanfic-pull-update"
          @click="handlePullUpdate"
        >
          <Loader2 v-if="busy" class="size-3.5 animate-spin" aria-hidden="true" />
          <Download v-else class="size-3.5" aria-hidden="true" />
          {{ pullPending || pulling ? t('fanficWatch.pullPending') : t('fanficWatch.pullUpdate') }}
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs hover:bg-muted disabled:opacity-50"
          :disabled="dismissing || busy"
          data-testid="fanfic-dismiss-update"
          @click="handleDismiss"
        >
          <EyeOff class="size-3.5" aria-hidden="true" />
          {{ t('fanficWatch.dismiss') }}
        </button>
      </div>

      <div v-if="showProgress" class="w-full space-y-1.5" data-testid="fanfic-pull-progress" role="status" aria-live="polite">
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
          <div
            class="h-full rounded-full bg-primary"
            :class="hasPercent ? 'transition-[width] duration-300 ease-out' : 'fanfic-pull-progress-bar w-1/3'"
            :style="hasPercent ? { width: barWidth } : undefined"
          />
        </div>
        <p class="text-xs text-muted-foreground">
          <span>{{ progressLabel }}</span>
          <span v-if="hasPercent" class="tabular-nums"> · {{ pullProgressPercent }}%</span>
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes fanfic-pull-indeterminate {
  0% {
    transform: translateX(-120%);
  }
  100% {
    transform: translateX(320%);
  }
}

.fanfic-pull-progress-bar {
  animation: fanfic-pull-indeterminate 1.2s ease-in-out infinite;
}
</style>
