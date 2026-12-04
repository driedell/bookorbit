<script setup lang="ts">
const props = defineProps<{ modelValue: boolean; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

function handleToggle() {
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    class="relative inline-flex h-6 w-[2.625rem] shrink-0 cursor-pointer rounded-full border-2 p-0 transition-colors focus:outline-none focus:ring-2 focus:ring-primary/50 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
    :class="modelValue ? 'border-primary bg-primary' : 'border-muted-foreground bg-card'"
    :disabled="disabled"
    @click="handleToggle"
  >
    <span
      class="pointer-events-none absolute top-0.5 inline-block size-4 rounded-full shadow-sm transition-[inset-inline-start]"
      :class="modelValue ? 'start-[1.25rem] bg-primary-foreground' : 'start-0.5 bg-muted-foreground'"
      style="transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)"
    />
  </button>
</template>
