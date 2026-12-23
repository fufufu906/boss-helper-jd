<script setup lang="ts">
import { computed, ref } from 'vue'

import { useHelper } from '@/composables/useHelper'
import type { useKeywordRotation } from '@/composables/useKeywordRotation'
import {
  at,
  allCities,
  parseWords,
  initialPlan,
  total,
  pairLabel,
  advance,
  type City,
  type RotationPlan,
} from '@/utils/keywordRotation'

const props = defineProps<{ rotation: ReturnType<typeof useKeywordRotation> }>()
const { plan, ready, busy, mode, info, error, start, cancel, edit } = props.rotation
const helper = useHelper()
const disabled = computed(
  () => !ready.value || busy.value || helper.workflow?.status.value === 'running',
)
const editing = ref(false)
const words = ref('')
const cities = ref<City[]>([])
const word = ref('')
const city = ref<City>('深圳')
const gap = ref(6)
const validation = ref('')
const choices = computed(() => {
  try {
    return parseWords(words.value)
  } catch {
    return []
  }
})
const active = computed(() => at(plan.value))
const following = computed(() => at(plan.value, plan.value.cities.length))
function open(p: RotationPlan) {
  editing.value = true
  validation.value = ''
  words.value = p.words.join('、')
  cities.value = [...p.cities]
  gap.value = p.gap
  word.value = at(p).word
  city.value = at(p).city
}
async function save() {
  try {
    const w = parseWords(words.value)
    const c = allCities.filter((v) => cities.value.includes(v))
    if (!w.includes(word.value) || !c.includes(city.value))
      throw Error('请选择有效的起始词和城市。')
    const index = w.indexOf(word.value) * c.length + c.indexOf(city.value)
    const same =
      index === plan.value.index &&
      JSON.stringify(w) === JSON.stringify(plan.value.words) &&
      JSON.stringify(c) === JSON.stringify(plan.value.cities)
    if (
      await edit({
        words: w,
        cities: c,
        index,
        completed: same ? plan.value.completed : 0,
        gap: Number(gap.value),
      })
    )
      editing.value = false
  } catch (e) {
    validation.value = (e as Error).message
  }
}
</script>

<template>
  <section class="space-y-2 rounded-lg border border-default p-3">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <strong>关键词轮询</strong>
      <UBadge color="primary" variant="soft">{{ pairLabel(active) }}</UBadge>
      <span class="text-sm">下一组 {{ pairLabel(at(plan, 1)) }}　下个词 {{ following.word }}</span>
      <span class="text-sm text-muted"
        >{{ plan.words.length }} 个词 × {{ plan.cities.length }} 个城市 · 已完成
        {{ plan.completed }}/{{ total(plan) }} 组</span
      >
    </div>
    <p class="text-sm text-muted">
      每组处理一页，保留当前页面的实习、学历等筛选。换词间隔 {{ plan.gap }} 分钟，投递仍按 AI
      评分和每日上限执行。
    </p>
    <div v-if="info" role="status" class="text-sm text-primary">{{ info }}</div>
    <div v-if="error" role="alert" class="text-sm text-error">{{ error }}</div>
    <div v-if="busy" class="flex items-center gap-3">
      <UButton color="warning" @click="cancel">暂停轮询</UButton>
      <span v-if="mode === 'apply'"
        >正在轮询投递 · 今日已投 {{ helper.statistics.todayData.value.success }} /
        {{ helper.conf.formData.deliveryLimit.value }}</span
      >
      <span v-else>只搜不投 · 不联系 HR，不改变投递进度</span>
    </div>
    <div v-else-if="!editing" class="flex items-center flex-wrap gap-2">
      <UButton color="primary" :disabled="disabled" @click="start('apply')">{{
        plan.completed > 0 && plan.completed < total(plan) ? '继续轮询投递' : '开始轮询投递'
      }}</UButton>
      <UButton variant="outline" :disabled="disabled" @click="start('search')"
        >试搜两组（不投递）</UButton
      >
      <UButton color="neutral" variant="soft" :disabled="disabled" @click="open(plan)"
        >编辑关键词与城市</UButton
      >
      <UButton color="neutral" variant="ghost" :disabled="disabled" @click="edit(advance(plan))"
        >跳过当前组</UButton
      >
    </div>
    <div v-else class="space-y-2 text-sm">
      <label class="block"
        >岗位关键词，按顺序搜索，支持换行、逗号或顿号
        <textarea
          v-model="words"
          rows="3"
          class="mt-1 w-full rounded border border-default p-2 bg-default"
        ></textarea>
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <label v-for="c in allCities" :key="c"
          ><input v-model="cities" type="checkbox" :value="c" /> {{ c }}</label
        >
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <label
          >起始关键词
          <select v-model="word" class="border border-default bg-default rounded p-1">
            <option v-for="w in choices" :key="w" :value="w">{{ w }}</option>
          </select></label
        >
        <label
          >起始城市
          <select v-model="city" class="border border-default bg-default rounded p-1">
            <option v-for="c in allCities.filter((v) => cities.includes(v))" :key="c">
              {{ c }}
            </option>
          </select></label
        >
        <label
          >换词间隔（分钟）<input
            v-model.number="gap"
            type="number"
            min="0"
            max="1440"
            step="1"
            class="border border-default bg-default rounded p-1 w-18"
        /></label>
      </div>
      <p class="text-muted">
        调整关键词、城市或起点会重新计算进度。已处理的岗位当天继续去重。换组至少间隔 6 秒。
      </p>
      <p v-if="validation" class="text-error">{{ validation }}</p>
      <div class="flex gap-2">
        <UButton :disabled="disabled" @click="save">保存轮询计划</UButton>
        <UButton color="neutral" variant="soft" @click="open(initialPlan())">恢复原计划</UButton>
        <UButton color="neutral" variant="ghost" @click="editing = false">取消</UButton>
      </div>
    </div>
  </section>
</template>
