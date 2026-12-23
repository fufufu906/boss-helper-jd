<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import type { ModelConf } from '@/composables/useModel'
import type { Prompt } from '@/types/formData'
import {
  applyOrganizedProfile,
  buildCandidatePrompt,
  prepareResumeText,
  profileSections,
  profileToText,
  compactIsCurrent,
  MAX_COMPACT_CHARS,
  validateCompactText,
} from '@/utils/candidateProfile'
import type { ResumeDraft } from '@/utils/candidateProfile'
import { organizeResume, summarizeResumeProfile, CompactDraftError } from '@/utils/organizeResume'
import { extractResumeFile } from '@/utils/resumeFile'
import type { ResumePromptMode } from '@/utils/resumePrompt'
import { MAX_RESUME_CHARS } from '@/utils/resumePrompt'

const props = defineProps<{ model?: ModelConf; active: boolean }>()
const draft = defineModel<ResumeDraft>('draft', { required: true })
const emit = defineEmits<{ apply: [prompt: Prompt] }>()
const open = ref(false)
const busy = ref(false)
const resume = computed({
  get: () => draft.value.source,
  set: (value: string) => {
    draft.value.source = value
  },
})
const rawResume = ref('')
const cleaned = computed(() => prepareResumeText(resume.value))
const stale = computed(() => !!draft.value.profile && cleaned.value !== draft.value.organizedSource)
const preferences = computed(() => draft.value.preferences)
const mode = computed({
  get: () => draft.value.promptMode ?? 'compact',
  set: (value: ResumePromptMode) => {
    draft.value.promptMode = value
  },
})
const compactCurrent = computed(() => {
  try {
    return compactIsCurrent(draft.value)
  } catch {
    return false
  }
})
const selectedPreview = computed(() => {
  try {
    return { prompt: buildCandidatePrompt(draft.value), error: '' }
  } catch (err) {
    return { prompt: [], error: err instanceof Error ? err.message : String(err) }
  }
})
const organizing = ref(false)
const confirmed = ref(false)
const notice = ref('')
const compactRecovery = ref<{ text: string; basedOn: string } | null>(null)
let controller: AbortController | undefined
let requestVersion = 0
const filename = ref('')
const error = ref('')
const applied = ref(false)
const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const fileStatus = ref<'idle' | 'reading' | 'ready' | 'error'>('idle')

function cancelOrganizing() {
  requestVersion++
  controller?.abort()
  controller = undefined
  if (organizing.value) notice.value = '已取消整理，原档案和提示词已保留。'
  organizing.value = false
}

watch(
  resume,
  () => {
    confirmed.value = false
    applied.value = false
    cancelOrganizing()
  },
  { flush: 'sync' },
)
watch(
  () => [draft.value.profile, draft.value.preferences, draft.value.compact, draft.value.promptMode],
  () => {
    confirmed.value = false
    applied.value = false
  },
  { deep: true, flush: 'sync' },
)
watch(
  () => props.active,
  (active) => {
    if (!active) {
      cancelOrganizing()
      rawResume.value = ''
    }
  },
)
watch(() => props.model?.key, cancelOrganizing)
onBeforeUnmount(cancelOrganizing)

async function organize() {
  if (organizing.value || busy.value) return
  error.value = ''
  notice.value = ''
  if (!props.model?.data) {
    error.value = '请先在右上角选择已配置的模型。'
    return
  }
  resume.value = cleaned.value
  const current = ++requestVersion
  const abort = new AbortController()
  controller = abort
  organizing.value = true
  confirmed.value = false
  try {
    const result = await organizeResume(
      resume.value,
      props.model.data,
      abort.signal,
      undefined,
      (message) => {
        if (current === requestVersion && !abort.signal.aborted) notice.value = message
      },
    )
    if (current !== requestVersion || abort.signal.aborted) return
    applyOrganizedProfile(draft.value, result.profile, result.source)
    notice.value = '完整档案已整理，正在生成可重复使用的精简档案…'
    try {
      await updateCompact(abort, current)
      if (current === requestVersion)
        notice.value = '两版档案已生成，请核对后选择模式并填入提示词。'
    } catch (err) {
      if (current === requestVersion) {
        notice.value = ''
        error.value = `完整档案已生成，精简未完成：${err instanceof Error ? err.message : String(err)}`
      }
    }
  } catch (err) {
    if (current !== requestVersion) return
    notice.value = ''
    error.value = `整理失败：${err instanceof Error ? err.message : String(err)}`
  } finally {
    if (current === requestVersion) {
      organizing.value = false
      controller = undefined
    }
  }
}

async function updateCompact(abort: AbortController, current: number) {
  if (!draft.value.profile || !props.model?.data) return
  const basedOn = profileToText(draft.value.profile)
  let text: string
  try {
    text = await summarizeResumeProfile(
      basedOn,
      props.model.data,
      abort.signal,
      undefined,
      (message) => {
        if (current === requestVersion && !abort.signal.aborted) notice.value = message
      },
    )
  } catch (err) {
    if (
      err instanceof CompactDraftError &&
      current === requestVersion &&
      !abort.signal.aborted &&
      draft.value.profile &&
      profileToText(draft.value.profile) === basedOn
    ) {
      compactRecovery.value = { text: err.draftText, basedOn }
    }
    throw err
  }
  if (current !== requestVersion || abort.signal.aborted) return
  if (!draft.value.profile || profileToText(draft.value.profile) !== basedOn)
    throw new Error('完整档案已修改，本次精简结果未应用，请重新生成。')
  draft.value.compact = { text, basedOn }
  compactRecovery.value = null
}

function adoptCompactRecovery() {
  try {
    if (
      !compactRecovery.value ||
      !draft.value.profile ||
      compactRecovery.value.basedOn !== profileToText(draft.value.profile) ||
      stale.value
    )
      throw new Error('草稿对应的档案已修改，请重新生成精简档案。')
    draft.value.compact = {
      ...compactRecovery.value,
      text: validateCompactText(compactRecovery.value.text),
    }
    compactRecovery.value = null
    error.value = ''
    notice.value = '已采用编辑后的精简草稿，请核对并确认后填入提示词。'
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function regenerateCompact() {
  if (busy.value || organizing.value || stale.value || !draft.value.profile || !props.model?.data)
    return
  const current = ++requestVersion
  const abort = new AbortController()
  controller = abort
  organizing.value = true
  confirmed.value = false
  error.value = ''
  notice.value = '正在根据当前完整档案生成精简版…'
  try {
    await updateCompact(abort, current)
    if (current === requestVersion) notice.value = '精简档案已更新，请核对后应用。'
  } catch (err) {
    if (current === requestVersion) {
      notice.value = ''
      error.value = `精简失败：${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    if (current === requestVersion) {
      organizing.value = false
      controller = undefined
    }
  }
}

async function loadFile(file?: File) {
  if (!file) {
    error.value = '没有读取到所选文件，请重新选择。'
    fileStatus.value = 'error'
    return
  }
  if (busy.value) return
  cancelOrganizing()
  busy.value = true
  filename.value = file.name
  fileStatus.value = 'reading'
  error.value = ''
  applied.value = false
  try {
    const text = await extractResumeFile(file)
    rawResume.value = text
    resume.value = prepareResumeText(text)
    fileStatus.value = 'ready'
  } catch (err) {
    fileStatus.value = 'error'
    error.value =
      (err instanceof Error ? err.message : String(err)) + ' 未替换已有文字，你也可以直接粘贴简历。'
  } finally {
    busy.value = false
  }
}

async function readFile(event: Event) {
  const input = event.target as HTMLInputElement
  await loadFile(input.files?.[0])
}

function openFileDialog() {
  if (busy.value || !fileInput.value) return
  fileInput.value.value = ''
  fileInput.value.click()
}

async function dropFile(event: DragEvent) {
  dragging.value = false
  await loadFile(event.dataTransfer?.files?.[0])
}

function apply() {
  error.value = ''
  try {
    if (!confirmed.value) throw new Error('请先核对档案并勾选确认。')
    emit('apply', buildCandidatePrompt(draft.value))
    applied.value = true
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function useResumeTarget() {
  draft.value.targetMode = 'resume'
  preferences.value.target = draft.value.profile?.target?.text ?? ''
}
</script>

<template>
  <section class="rounded-lg border border-default p-4 space-y-3">
    <UButton color="primary" variant="soft" :aria-expanded="open" @click="open = !open"
      >导入简历，生成提示词</UButton
    >
    <fieldset class="space-y-2 rounded-lg bg-primary/5 p-3">
      <legend class="font-medium">招呼语生成模式</legend>
      <label class="mr-4"
        ><input v-model="mode" type="radio" value="compact" /> 精简版（默认）</label
      >
      <label><input v-model="mode" type="radio" value="full" /> 完整版</label>
      <p class="text-sm text-muted">
        精简版发送简短规则和精简档案；完整版发送完整规则和全部经历。切换后须重新确认并填入下方消息，再保存。
      </p>
    </fieldset>
    <div v-if="open" class="space-y-3">
      <p class="text-sm text-muted">
        ① 导入并清理简历 → ② AI整理档案 → ③ 核对后生成提示词。
        点击“AI整理简历”会将下方清理后的文字发送给所选模型；测试招呼语时使用确认后的档案。
        整理完成后还会调用一次模型生成精简档案，之后投递直接复用。
      </p>
      <div
        role="button"
        tabindex="0"
        class="group flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-5 text-center transition-colors"
        :class="
          dragging
            ? 'border-primary bg-primary/10'
            : 'border-primary/50 bg-primary/5 hover:border-primary hover:bg-primary/10'
        "
        @dragenter.prevent="dragging = true"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="dropFile"
        @click="openFileDialog"
        @keydown.enter.self.prevent="openFileDialog"
        @keydown.space.self.prevent="openFileDialog"
      >
        <input
          ref="fileInput"
          type="file"
          accept=".pdf,.docx,.txt,.md"
          :disabled="busy"
          class="sr-only"
          @click.stop
          @change="readFile"
        />
        <UIcon
          :name="busy ? 'i-line-md-loading-twotone-loop' : 'i-lucide-file-up'"
          class="size-9 text-primary"
        />
        <UButton
          type="button"
          size="lg"
          :loading="busy"
          :disabled="busy"
          @click.stop="openFileDialog"
        >
          {{ busy ? '正在解析简历…' : filename ? '重新选择简历文件' : '选择简历文件' }}
        </UButton>
        <span class="text-sm text-muted">也可以把文件拖到这里</span>
        <span class="text-xs text-muted">支持 PDF、DOCX、TXT、MD，最大 10MB</span>
      </div>
      <p v-if="busy" role="status" class="sr-only">正在读取简历…</p>
      <p
        v-if="filename"
        role="status"
        class="rounded-md px-3 py-2 text-sm"
        :class="
          fileStatus === 'ready'
            ? 'bg-success/10 text-success'
            : fileStatus === 'error'
              ? 'bg-error/10 text-error'
              : 'bg-info/10 text-info'
        "
      >
        <UIcon
          :name="
            fileStatus === 'ready'
              ? 'i-lucide-circle-check'
              : fileStatus === 'error'
                ? 'i-lucide-circle-x'
                : 'i-line-md-loading-twotone-loop'
          "
          class="mr-1 align-middle"
        />
        {{
          fileStatus === 'ready'
            ? `读取完成：${filename}`
            : fileStatus === 'error'
              ? `读取失败：${filename}。${error}`
              : `已选择，正在解析：${filename}`
        }}
      </p>
      <label class="block space-y-2">
        <span class="font-medium"
          >1. 核对简历文字，也可直接粘贴（{{ resume.length }}/{{ MAX_RESUME_CHARS }}字）</span
        >
        <UTextarea
          v-model="resume"
          :rows="8"
          class="w-full"
          placeholder="检查姓名、学历、日期与项目经历，删除不希望提供给模型的联系方式。"
          @update:model-value="applied = false"
        />
      </label>
      <p class="text-sm text-muted">
        自动清理电话、邮箱、常见链接、重复短页眉和中文异常空格；请检查清理预览是否遗漏或误删。
      </p>
      <details v-if="rawResume" class="text-sm">
        <summary class="cursor-pointer">对照提取原文（只在本次窗口保留）</summary>
        <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words">{{ rawResume }}</pre>
      </details>
      <details v-if="cleaned !== resume" class="text-sm">
        <summary class="cursor-pointer">查看实际发送给模型的清理预览</summary>
        <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words">{{ cleaned }}</pre>
      </details>
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          :loading="organizing"
          :disabled="busy || organizing || !cleaned || !model?.data"
          @click="organize"
          >2. AI整理简历</UButton
        >
        <UButton v-if="organizing" color="neutral" variant="outline" @click="cancelOrganizing"
          >取消整理</UButton
        >
        <span class="text-sm text-muted">{{
          model ? `使用模型：${model.name}` : '请先在弹窗右上角选择模型'
        }}</span>
      </div>
      <p v-if="notice" role="status" class="text-sm">{{ notice }}</p>
      <p v-if="error" role="alert" class="text-error whitespace-pre-wrap">{{ error }}</p>
      <p v-if="error" class="text-sm text-muted">原档案和提示词已保留。</p>
      <p v-if="stale" role="alert" class="text-warning">
        简历已更换或修改，以下为旧档案，请重新整理后再确认。
      </p>
      <div v-if="draft.profile" class="space-y-4 rounded-lg border border-default p-3">
        <h3 class="font-semibold">3. 核对候选人档案</h3>
        <p class="text-sm text-muted">
          可以编辑归纳后的经历、删除不适合的条目；展开每条“原文证据”核对日期、数字和交付范围。
        </p>
        <div v-if="draft.profile.questions.length" class="rounded-md bg-warning/10 p-3">
          <p class="font-medium">待确认（不会写入招呼语）</p>
          <ul class="list-disc pl-5">
            <li v-for="(question, index) in draft.profile.questions" :key="index">
              {{ question }}
            </li>
          </ul>
        </div>
        <section v-for="section in profileSections" :key="section.key" class="space-y-2">
          <h4 class="font-medium">{{ section.label }}</h4>
          <p v-if="!draft.profile[section.key].length" class="text-sm text-muted">
            简历中未整理出明确资料，可在上方文字中补充后重新整理。
          </p>
          <div v-for="(fact, index) in draft.profile[section.key]" :key="index" class="space-y-1">
            <div class="flex gap-2 items-start">
              <UTextarea
                v-model="fact.text"
                :rows="3"
                class="flex-1"
                :aria-label="`${section.label}第${index + 1}条`"
              />
              <UButton
                color="neutral"
                variant="ghost"
                @click="draft.profile[section.key].splice(index, 1)"
                >删除</UButton
              >
            </div>
            <details class="text-sm">
              <summary class="cursor-pointer text-muted">原文证据</summary>
              <p class="whitespace-pre-wrap break-words">{{ fact.source }}</p>
            </details>
          </div>
        </section>
      </div>
      <p class="font-medium">求职安排（与确认后的档案一起用于招呼语）</p>
      <section v-if="draft.profile" class="space-y-2 rounded-lg border border-default p-3">
        <h3 class="font-semibold">精简档案（生成一次，投递时复用）</h3>
        <div v-if="compactRecovery" class="space-y-2 rounded-md bg-warning/10 p-3">
          <p>待修改草稿：{{ compactRecovery.text.length }}字（尚未采用，原精简档案仍保留）</p>
          <UTextarea
            v-model="compactRecovery.text"
            :rows="8"
            class="w-full"
            :disabled="organizing"
          />
          <UButton
            :disabled="
              organizing ||
              busy ||
              stale ||
              !compactRecovery.text.trim() ||
              compactRecovery.text.length > MAX_COMPACT_CHARS
            "
            @click="adoptCompactRecovery"
            >采用修改后的草稿</UButton
          >
        </div>
        <p class="text-sm text-muted">
          建议500—800字，最多{{
            MAX_COMPACT_CHARS
          }}字。保留各公司、项目及不同方向的代表能力；请核对精简后有无遗漏或事实变化。
        </p>
        <UButton
          :disabled="busy || organizing || stale || !model?.data"
          @click="regenerateCompact"
          >{{ draft.compact ? '更新精简档案' : '生成精简档案' }}</UButton
        >
        <p v-if="!compactCurrent" class="text-warning">
          精简档案尚未生成或已过时；可更新后使用，也可切换完整版。
        </p>
        <label v-if="draft.compact" class="block space-y-1">
          <span>精简档案：{{ draft.compact.text.length }}字</span>
          <UTextarea v-model="draft.compact.text" :rows="8" class="w-full" :disabled="organizing" />
        </label>
        <p class="text-sm text-muted">
          完整档案仍保留。修改完整档案后需更新精简版；修改出勤安排不需要重新调用模型。
        </p>
      </section>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="space-y-1">
          <label class="block space-y-1"
            ><span class="block">求职方向（从简历提取，可修改）</span>
            <UInput
              v-model="preferences.target"
              class="w-full"
              placeholder="整理后自动填入，未明确写出则留空"
              @update:model-value="draft.targetMode = 'manual'"
            />
          </label>
          <p v-if="draft.targetMode === 'manual'" class="text-sm text-muted">
            使用手动填写的方向，重新整理不会覆盖。
          </p>
          <UButton
            v-if="draft.profile && draft.targetMode === 'manual'"
            size="xs"
            variant="ghost"
            :disabled="stale"
            @click="useResumeTarget"
            >使用简历中的方向</UButton
          >
          <details v-if="draft.profile?.target" class="text-sm">
            <summary class="cursor-pointer text-muted">求职方向的原文依据</summary>
            <p class="whitespace-pre-wrap">{{ draft.profile.target.source }}</p>
          </details>
          <p v-else-if="draft.profile && !stale" class="text-sm text-muted">
            未提取到明确求职意向，可自行填写。
          </p>
        </div>
        <label class="space-y-1"
          ><span class="block">每周出勤</span
          ><UInput v-model="preferences.days" placeholder="未确定可留空" class="w-full"
        /></label>
        <label class="space-y-1"
          ><span class="block">可持续时间</span
          ><UInput v-model="preferences.duration" placeholder="未确定可留空" class="w-full"
        /></label>
        <label class="space-y-1"
          ><span class="block">到岗时间</span
          ><UInput v-model="preferences.arrival" placeholder="未确定可留空" class="w-full"
        /></label>
      </div>
      <label v-if="draft.profile" class="flex items-start gap-2">
        <input v-model="confirmed" type="checkbox" :disabled="stale || organizing || busy" />
        <span>我已核对所选版本的经历、数字和求职安排，并处理待确认问题；保留的内容真实准确。</span>
      </label>
      <UButton
        :disabled="
          busy || organizing || stale || !confirmed || !draft.profile || !!selectedPreview.error
        "
        @click="apply"
        >确认档案并填入下方 system/user</UButton
      >
      <details v-if="selectedPreview.prompt.length" class="text-sm">
        <summary class="cursor-pointer">
          查看所选版本模板（{{
            selectedPreview.prompt.reduce((n, p) => n + p.content.length, 0)
          }}字，含岗位占位符，非token数）
        </summary>
        <div v-for="(item, index) in selectedPreview.prompt" :key="index">
          <strong>{{ item.role }}</strong>
          <pre class="max-h-64 overflow-auto whitespace-pre-wrap break-words">{{
            item.content
          }}</pre>
        </div>
      </details>
      <p v-else-if="draft.profile" class="text-sm text-warning">{{ selectedPreview.error }}</p>
      <p class="text-sm text-muted">
        会替换下方消息，可撤销本次替换。点击底部“保存”后，档案与提示词一并保存在当前插件。
      </p>
      <p v-if="applied" role="status" class="text-success">
        已填入。请检查下方提示词，再测试或保存。
      </p>
    </div>
  </section>
</template>
