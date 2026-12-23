<script setup lang="ts">
import { VITE_VERSION } from '@/composables/useHelper'
const emit = defineEmits<{ close: [value: boolean] }>()
</script>
<template>
  <UModal title="Boss Helper JD">
    <template #body>
      <p>当前版本 v{{ VITE_VERSION }}</p>
      <ULink to="https://github.com/fufufu906/boss-helper-jd" target="_blank">项目与更新说明</ULink>
    </template>
    <template #footer>
      <UButton @click="emit('close', false)">关闭</UButton>
    </template>
  </UModal>
</template>
