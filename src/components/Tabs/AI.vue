<script lang="ts" setup>
import { ref } from 'vue'

import LLMModelManage from '@/components/AI/LLMModelManage.vue'
import LLMPromptEdit from '@/components/AI/LLMPromptEdit.vue'
import FormSwitch from '@/components/Tabs/ConfigItem/Form/FormSwitch.vue'
import { formInfoData, useConf } from '@/composables/conf'
import { useHelper } from '@/composables/useHelper'
import { counter } from '@/message'
import type { FormDataAi } from '@/types/formData'
import { confirmedResume, defaultThreshold } from '@/utils/jobMatch'
import { importResumes, type LocalPresets } from '@/utils/resumePresets'

const helper = useHelper()
const files = ref<HTMLInputElement | null>(null)
const importing = ref(false)
const toast = useToast()
const db: LocalPresets = {
  read: (key, fallback) => counter.storageGet(key, fallback),
  write: (key, value) => counter.storageSet(key, value),
}

async function readFiles() {
  const selected = Array.from(files.value?.files ?? [])
  if (!selected.length || importing.value || busy.value) return
  importing.value = true
  try {
    const result = await importResumes(selected, conf.formData, db)
    conf.formDataPresets.value = result.presets
    toast.add({
      title:
        '已导入 ' +
        result.imported.length +
        ' 份，已存在 ' +
        result.existing.length +
        ' 份。请在「当前简历」中选择。',
      color: 'success',
    })
  } catch (e) {
    toast.add({ title: e instanceof Error ? e.message : '导入失败', color: 'error' })
  } finally {
    importing.value = false
    if (files.value) files.value.value = ''
  }
}

const conf = useConf()
const switching = ref(false)
const automatic = computed(() => conf.routing.value.enabled)
const routingError = computed(() => (conf.routing.value.enabled ? conf.routing.value.error : ''))
async function switchMode(on: boolean) {
  if (busy.value || switching.value) return
  switching.value = true
  try {
    await conf.toggleRouting(on)
    toast.add({
      title: on ? '已启用按 JD 自动选简历' : '已恢复手动选择及原有筛选配置',
      color: 'success',
    })
  } catch (e) {
    toast.add({ title: e instanceof Error ? e.message : '无法切换简历选择方式', color: 'error' })
  } finally {
    switching.value = false
  }
}
const aiBoxShow = ref(false)
const openMatch = ref(false)
const match = computed(() => conf.formData.aiFiltering.match)
const hasResume = computed(() => !!confirmedResume(conf.formData.aiGreeting.prompt))
const busy = computed(() => helper.workflow?.status.value === 'running')

function editScoring() {
  openMatch.value = true
  aiBox.value = 'aiFiltering'
  aiBoxShow.value = true
}

const aiConfBoxShow = ref(false)
const aiBox = ref<'aiGreeting' | 'aiFiltering' | 'aiReply' | 'record'>('aiGreeting')

function change(v: Partial<FormDataAi>) {
  v.enable = !v.enable
  conf.confSaving()
}
</script>

<template>
  <div class="flex flex-col gap-3" data-help="AI 配置">
    <section class="rounded-lg border border-default p-3 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <strong>简历选择</strong>
        <div class="flex gap-1">
          <UButton
            size="sm"
            :variant="automatic ? 'solid' : 'outline'"
            :disabled="busy || conf.isLoading.value || switching || importing"
            @click="switchMode(true)"
            >按 JD 自动选择</UButton
          >
          <UButton
            size="sm"
            :variant="automatic ? 'outline' : 'solid'"
            color="neutral"
            :disabled="busy || conf.isLoading.value || switching || importing"
            @click="switchMode(false)"
            >手动选择</UButton
          >
        </div>
      </div>
      <template v-if="automatic">
        <p v-if="routingError" role="alert" class="text-error">{{ routingError }}</p>
        <template v-else>
          <div class="flex flex-wrap gap-2">
            <UBadge
              v-for="name in ['AI 开发岗', 'AI 测评岗', 'AI 产品岗']"
              :key="name"
              variant="soft"
              >{{ name }}</UBadge
            >
          </div>
          <p class="text-sm text-muted">
            按岗位职责在本机选一份简历。评分达到门槛后，用同一份生成招呼语。不会切换 BOSS 附件。
          </p>
          <p v-if="conf.formData.aiGreeting.autoSupplementOnly ?? true" class="text-sm">
            只写第二段，前 30 字点明做过的相关工作，优先写具体成果。超过 80 字自动精简。
          </p>
          <p class="text-sm">
            {{
              conf.formData.aiGreeting.enable
                ? '已开启投递后发送 AI 招呼语'
                : '仅生成草稿，不自动发送 AI 招呼语'
            }}。自动模式不使用固定招呼语。可在岗位卡片上悬停查看分数、简历与草稿。
          </p>
        </template>
      </template>
      <template v-else>
        <div class="flex flex-wrap items-center gap-3">
          <strong>当前简历</strong>
          <USelectMenu
            :model-value="conf.formDataPreset.value"
            :items="conf.formDataPresets.value"
            value-key="value"
            label-key="label"
            :search-input="false"
            :disabled="busy || importing || conf.isLoading.value"
            @update:model-value="(id) => id && conf.switchPreset(id)"
          />
          <input
            ref="files"
            hidden
            type="file"
            accept=".pdf,.docx,.txt,.md"
            multiple
            @change="readFiles"
          />
          <UButton
            variant="outline"
            :loading="importing"
            :disabled="busy || conf.isLoading.value"
            @click="files?.click()"
            >导入多份简历</UButton
          >
        </div>
        <p class="text-sm text-muted">手动切换时会同时切换筛选条件和招呼语。</p>
      </template>
    </section>
    <section class="rounded-lg border border-default p-3 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <strong>Ghost Job 评分</strong>
        <UBadge
          :color="
            automatic || (match?.enabled && conf.formData.aiFiltering.enable)
              ? 'success'
              : 'neutral'
          "
          variant="soft"
        >
          {{
            automatic || (match?.enabled && conf.formData.aiFiltering.enable) ? '已启用' : '未启用'
          }}
          · ≥ {{ match?.threshold ?? defaultThreshold }} 分
        </UBadge>
      </div>
      <p class="text-sm text-muted">按岗位职责评估，命中明确排除项直接跳过。可先测试，不会投递。</p>
      <div class="flex flex-wrap items-center gap-2">
        <UButton :disabled="busy" @click="editScoring">{{
          automatic ? '评分与测试' : '设置评分'
        }}</UButton>
        <UButton
          :disabled="busy"
          color="neutral"
          variant="outline"
          @click="
            () => {
              aiBox = 'aiGreeting'
              aiBoxShow = true
            }
          "
        >
          {{ automatic ? '招呼语设置' : hasResume ? '简历与招呼语' : '导入简历' }}
        </UButton>
        <span v-if="!automatic" class="text-xs text-muted">{{
          hasResume
            ? match?.enabled && match.useResume
              ? '评分结合已确认简历'
              : '已保存简历'
            : '可仅按求职要求评分'
        }}</span>
      </div>
    </section>
    <div class="flex flex-wrap gap-3">
      <FormSwitch
        :label="automatic ? '投递后发送 AI 招呼语' : formInfoData.aiGreeting.label"
        :data-help="formInfoData.aiGreeting['data-help']"
        :data="conf.formData.aiGreeting"
        :lock="helper.workflow?.status.value === 'running'"
        @show="
          () => {
            aiBox = 'aiGreeting'
            aiBoxShow = true
          }
        "
        @change="change"
      />
      <FormSwitch
        v-if="!automatic"
        :label="formInfoData.aiFiltering.label"
        :data-help="formInfoData.aiFiltering['data-help']"
        :data="conf.formData.aiFiltering"
        :lock="helper.workflow?.status.value === 'running'"
        @show="
          () => {
            openMatch = false
            aiBox = 'aiFiltering'
            aiBoxShow = true
          }
        "
        @change="change"
      />
      <FormSwitch
        :label="formInfoData.aiReply.label"
        :data-help="formInfoData.aiReply['data-help']"
        :data="conf.formData.aiReply"
        disabled
        @show="
          () => {
            aiBox = 'aiReply'
            aiBoxShow = true
          }
        "
        @change="change"
      />
      <!-- <formSwitch
      v-bind="formInfoData.record"
      :data="formData.record"
      @show="
        aiBox = 'record';
        aiBoxShow = true;
      "
      @change="change"
    /> -->
    </div>
    <div>
      <LLMModelManage>
        <UButton
          color="primary"
          data-help="配置需要使用的LLM大模型"
          @click="
            () => {
              aiConfBoxShow = true
            }
          "
        >
          模型配置
        </UButton>
      </LLMModelManage>
    </div>

    <LLMPromptEdit
      v-if="aiBoxShow && aiBox !== 'record'"
      v-model="aiBoxShow"
      :key="aiBox"
      :open-match="openMatch && aiBox === 'aiFiltering'"
      :data="aiBox"
    />
  </div>
</template>
