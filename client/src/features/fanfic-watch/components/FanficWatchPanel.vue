<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Bell, Download, EyeOff, ExternalLink } from '@lucide/vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

const props = defineProps<{
  bookId: number
  linkUrl: string | null
  canWatch: boolean
  enabled: boolean
  updateAvailable: boolean
  pullUnsupported: boolean
  pullPending: boolean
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
      <label :for="watchId" class="text-xs text-foreground">{{ t('fanficWatch.watch') }}</label>
      <ToggleSwitch :id="watchId" :model-value="enabled" :disabled="saving || pullUnsupported" @update:model-value="handleToggleWatch" />
    </div>
    <span class="text-[10px] text-muted-foreground">{{ t('fanficWatch.shortDescription') }}</span>

    <p v-if="pullUnsupported" class="basis-full text-xs text-amber-600 dark:text-amber-400">
      {{ t('fanficWatch.bookPerFileWarning') }}
    </p>

    <div
      v-if="enabled && updateAvailable"
      class="basis-full flex w-full flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
      data-testid="fanfic-watch-update-banner"
    >
      <Bell class="size-4 text-primary shrink-0" aria-hidden="true" />
      <span class="text-sm text-foreground flex-1 min-w-[12rem]">{{ t('fanficWatch.newChapters') }}</span>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        :disabled="pulling || pullUnsupported"
        data-testid="fanfic-pull-update"
        @click="handlePullUpdate"
      >
        <Download class="size-3.5" aria-hidden="true" />
        {{ pullPending ? t('fanficWatch.pullPending') : t('fanficWatch.pullUpdate') }}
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
  </div>
</template>
