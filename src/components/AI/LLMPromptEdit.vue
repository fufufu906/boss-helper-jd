<script lang="ts" setup>
import type { SelectMenuItem, TableColumn } from '@nuxt/ui'
import UBadge from '@nuxt/ui/components/Badge.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import UPopover from '@nuxt/ui/components/Popover.vue'
import { h, reactive, ref } from 'vue'

import ResumePromptImport from '@/components/AI/ResumePromptImport.vue'
import JobCard from '@/components/JobCard.vue'
import { formInfoData, defaultFormData, useConf } from '@/composables/conf'
import { modelPair, prepareAutoReview } from '@/composables/useApplying/autoMatch'
import { parseFiltering } from '@/composables/useApplying/utils'
import { useHelper } from '@/composables/useHelper'
import type { JobData } from '@/composables/useHelper'
import { ChatModel, useModel } from '@/composables/useModel'
import type { Prompt } from '@/types/formData'
import { renderTemplate } from '@/utils/ai'
import { selectResume } from '@/utils/autoResume'
import { createResumeDraft, prepareResumeText } from '@/utils/candidateProfile'
import {
  confirmedResume,
  defaultThreshold,
  defaultRequirement,
  greetingPrompt,
  jobInputError,
  matchDecision,
  matchPrompt,
  matchSettingsError,
  type MatchSettings,
} from '@/utils/jobMatch'
import { logger } from '@/utils/logger'
import { finishSupplement } from '@/utils/supplement'

const props = defineProps<{
  data: 'aiGreeting' | 'aiFiltering' | 'aiReply'
  openMatch?: boolean
}>()
const toast = useToast()
const helper = useHelper()
const conf = useConf()
const model = useModel()
const auto = conf.routing.value
const pool = auto.enabled ? auto.pool : undefined
const automatic = auto.enabled && props.data !== 'aiReply'
const pair = modelPair(conf.formData, model.modelData.value)
const show = defineModel<boolean>({ required: true })
const currentModel = ref(
  conf.formData[props.data].model ||
    (automatic && props.data === 'aiGreeting' ? pair.greeting : undefined) ||
    (props.data === 'aiFiltering' ? conf.formData.aiGreeting.model : undefined) ||
    (model.modelData.value.length === 1 ? model.modelData.value[0]?.key : undefined),
)
const currentModelData = computed(() =>
  model.modelData.value.find((v) => v.key === currentModel.value),
)
const modelItems = computed(() =>
  model.modelData.value.map(
    (v) => ({ ...v, avatar: { src: v.data?.avatar ?? '', loading: 'lazy' } }) as SelectMenuItem,
  ),
)

const score = ref(props.data === 'aiFiltering' ? (conf.formData[props.data].score ?? 10) : 10)

const role = ['system', 'user', 'assistant']

const message = ref<Prompt>(jsonClone(conf.formData[props.data].prompt))
const beforeResumeImport = ref<Prompt | null>(null)
const resumeDraft = ref(jsonClone(conf.formData[props.data].resumeDraft ?? createResumeDraft()))

const savedMatch = conf.formData.aiFiltering.match
const resume = computed(() => confirmedResume(conf.formData.aiGreeting.prompt))
const match = reactive<MatchSettings>({
  enabled: !!(automatic || props.openMatch || savedMatch?.enabled),
  threshold: savedMatch?.threshold ?? defaultThreshold,
  requirement: savedMatch?.requirement ?? defaultRequirement,
  useResume: automatic
    ? true
    : (savedMatch?.useResume ??
      (!!resume.value && currentModel.value === conf.formData.aiGreeting.model)),
})
const matching = computed(() => props.data === 'aiFiltering' && match.enabled)
const supplement = ref(
  props.data === 'aiGreeting' &&
    (automatic
      ? (conf.formData.aiGreeting.autoSupplementOnly ?? true)
      : !!conf.formData.aiGreeting.supplementOnly),
)
const configWarning = computed(() => {
  if (auto.enabled && !pool) return auto.error || '没有可用的简历'
  if (matching.value) return matchSettingsError(match, pool?.development.text ?? resume.value)
  if (automatic) return ''
  if (supplement.value && !confirmedResume(message.value))
    return '请先导入简历，核对后填入下方消息。'
  return ''
})
function autoSummary(job: JobData) {
  if (!pool) return ''
  try {
    return selectResume(pool, job).summary
  } catch (e) {
    return e instanceof Error ? e.message : '没有可选简历'
  }
}
function activePrompt(job?: JobData): Prompt {
  if (automatic) {
    if (!pool || !job) return []
    const { candidate } = selectResume(pool, job)
    return matching.value
      ? matchPrompt(match, candidate.text)
      : greetingPrompt(candidate.prompt, supplement.value)
  }
  if (matching.value) return matchPrompt(match, resume.value)
  return greetingPrompt(message.value, supplement.value)
}
function previewJobPrompt(job: JobData) {
  if (configWarning.value) return []
  let prompt: Prompt
  try {
    prompt = activePrompt(job)
  } catch {
    return []
  }
  return prompt.map((item) => ({
    ...item,
    content: renderTemplate(item.content, { jobData: job, rawData: null, state: {} }),
  }))
}

function applyResumePrompt(prompt: Prompt) {
  beforeResumeImport.value = jsonClone(message.value)
  message.value = prompt
}

function undoResumeImport() {
  if (beforeResumeImport.value) {
    message.value = beforeResumeImport.value
    beforeResumeImport.value = null
  }
}

function inputExample() {
  message.value = jsonClone(defaultFormData[props.data].prompt)
}

function removeMessage(item: Prompt[number]) {
  message.value = message.value.filter((v) => v !== item)
}

function addMessage() {
  message.value.push({ role: 'user', content: '' })
}

const testDialog = ref(false)

interface TestData {
  key: string
  job: JobData
  checked: boolean | string | number
  loading: boolean
}
interface TestContent {
  time: string
  error?: string
  reasoning_content?: string | null
  content?: string
}

const testData = reactive<Array<TestData>>([])
const testExpanded = ref<Record<string, boolean>>({})
const testDataContent = reactive<Record<string, TestContent[]>>({})

const testTableColumns: TableColumn<TestData>[] = [
  {
    id: 'expand',
    header: '',
    cell: ({ row }) =>
      h(UButton, {
        color: 'neutral',
        variant: 'ghost',
        icon: 'i-lucide-chevron-down',
        square: true,
        size: 'xs',
        'aria-label': 'Expand',
        ui: {
          leadingIcon: [
            'transition-transform',
            row.getIsExpanded() ? 'duration-200 rotate-180' : '',
          ],
        },
        onClick: (event: MouseEvent) => {
          event.stopPropagation()
          row.toggleExpanded()
        },
      }),
  },
  {
    id: 'jobName',
    header: '岗位名',
    accessorFn: (row) => row.job.jobName,
    cell: ({ row }) =>
      h(
        UPopover,
        {
          mode: 'hover',
          portal: testModelRef.value?.parentElement ?? false,
        },
        {
          default: () =>
            h('div', { class: 'flex items-center gap-1' }, [
              row.original.loading
                ? h(UBadge, {
                    trailingIcon: 'i-line-md-loading-twotone-loop',
                    variant: 'soft',
                    color: 'neutral',
                  })
                : null,
              h('span', row.original.job.jobName),
            ]),
          content: () => h(JobCard, { job: row.original.job, hover: false, style: 'width: 300px' }),
        },
      ),
  },
  {
    id: 'jobDescription',
    header: '岗位描述',
    accessorFn: (row) => row.job.jobDescription,
    cell: ({ row }) =>
      h(
        'div',
        {
          class: 'truncate',
          title: row.original.job.jobDescription,
        },
        row.original.job.jobDescription,
      ),
  },
]

const testJobLoading = ref(false)
const testJobStop = ref(true)
const addingJobs = ref(false)
const testError = ref('')
const pastedTitle = ref('')
const pastedJD = ref('')
let pasteId = 0
function addPastedJob() {
  if (!pastedJD.value.trim() || testJobLoading.value || addingJobs.value) return
  const key = 'preview-only-' + ++pasteId
  const name = pastedTitle.value.trim() || '手动粘贴的岗位'
  const job: JobData = {
    key,
    jobName: name,
    positionName: name,
    jobDescription: pastedJD.value.trim(),
    experienceName: '',
    degreeName: '',
    salary: '',
    showSkills: [],
    jobLabels: [],
    skills: [],
    boss: { name: '', title: '', avatar: '', certificated: false },
    brand: { name: '', logo: '', scale: '', industry: '', introduce: '', labels: [] },
  }
  testData.push({ key, job, checked: false, loading: false })
  testDataContent[key] = []
  pastedTitle.value = ''
  pastedJD.value = ''
  testError.value = ''
}

async function addTestJob(n: number) {
  if (addingJobs.value || testJobLoading.value) return
  addingJobs.value = true
  testError.value = ''
  try {
    let count = 0
    for (let item of helper.jobList.value) {
      if (testData.some((v) => v.job.key === item.key)) {
        continue
      }
      await helper.onJobCardClick(item.key) // 触发加载更多数据
      const data = helper.jobMaps.get(item.key)
      if (data) {
        item = data.jobData
      }
      testData.push({ key: item.key, job: item, checked: false, loading: false })
      testDataContent[item.key] = []
      count++
      if (count >= n) {
        break
      }
    }
  } catch (err) {
    testError.value = errorHandle(err)
  } finally {
    addingJobs.value = false
  }
}

async function testJob() {
  if (!testJobStop.value) {
    testJobStop.value = true
    return
  }
  if (testJobLoading.value || addingJobs.value) return
  testError.value = ''
  if (pastedJD.value.trim()) addPastedJob()
  if (!testData.length) {
    testError.value = '请先粘贴岗位描述或从页面添加一个岗位，再开始测试。'
    return
  }
  if (configWarning.value) {
    testError.value = configWarning.value
    return
  }
  const md = model.modelData.value.find((v) => currentModel.value === v.key)
  if (!currentModel.value || !md) {
    testError.value = '请在上级弹窗右上角选择模型'
    toast.add({
      title: '请在上级弹窗右上角选择模型',
      color: 'warning',
    })
    return
  }
  testJobLoading.value = true
  testJobStop.value = false
  try {
    // Isolate preview agents and their messages from the application's live workflow.
    const previewModel = new ChatModel(helper)
    const review =
      automatic && matching.value && pool
        ? prepareAutoReview(
            previewModel,
            pool,
            match,
            {
              filter: currentModel.value,
              greeting: conf.formData.aiGreeting.model || currentModel.value,
            },
            conf.formData.aiGreeting.autoSupplementOnly ?? true,
            true,
          )
        : undefined
    if (
      !review &&
      !previewModel.createAgent(
        {
          prompt: activePrompt(),
          model: currentModel.value,
          enable: true,
        },
        props.data === 'aiFiltering' ? 'filtering' : 'greetings',
        {
          json: props.data === 'aiFiltering',
        },
      )
    ) {
      throw new Error('AI模型未配置, 初始化失败')
    }
    const handle = async (item: TestData) => {
      if (testJobStop.value) {
        return
      }
      item.loading = true
      testExpanded.value[item.key] = true
      try {
        if (matching.value || supplement.value) {
          const error = jobInputError(item.job.jobDescription)
          if (error) throw new Error(error)
        }
        if (review) {
          const result = await review(
            { jobData: item.job, rawData: null, state: {} },
            () => testJobStop.value,
          )
          testDataContent[item.key]?.push({
            time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
            content: result.message + (result.text ? '\n招呼语草稿：' + result.text : ''),
          })
          return
        }
        const previewPrompt = activePrompt(item.job)
        const content = await previewModel
          .chat(
            props.data === 'aiFiltering' ? 'filtering' : 'greetings',
            {
              jobData: item.job,
              rawData: null,
              state: {},
            },
            {
              disableMessages: true,
              prompt: previewPrompt,
            },
          )
          .then((r) => Promise.all([r.text, r.finalStep.then((x) => x.reasoningText)]))
        if (!content[0]?.trim()) {
          throw new Error('模型请求结束，但没有返回正文。请检查模型是否仅返回了推理内容。')
        }
        if (supplement.value) {
          const checked = await finishSupplement({
            raw: content[0],
            job: item.job,
            resume: confirmedResume(previewPrompt),
            prompt: previewPrompt,
            preview: true,
            stopped: () => testJobStop.value,
            rewrite: async (prompt) =>
              (
                await previewModel.chat(
                  'greetings',
                  { jobData: item.job, rawData: null, state: {} },
                  { disableMessages: true, prompt },
                )
              ).text,
          })
          content[0] = [checked.note, checked.text || checked.reason].filter(Boolean).join('\n')
        }
        if (props.data === 'aiFiltering' && content[0]) {
          content[0] = matching.value
            ? matchDecision(content[0], match.threshold).message
            : parseFiltering(content[0]).message
        }
        testDataContent[item.key]?.push({
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          reasoning_content: supplement.value ? undefined : content[1],
          content: content[0],
        })
      } catch (err) {
        const errMsg = errorHandle(err)
        testDataContent[item.key]?.push({
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          error: errMsg,
        })
        logger.error('TestJobError', err)
        toast.add({
          title: errMsg,
          color: 'error',
        })
      } finally {
        item.loading = false
      }
    }

    for (let i = 0; i < testData.length; i += 4) {
      const batch = testData.slice(i, i + 4)
      await Promise.all(batch.map(handle))
    }
  } catch (err: any) {
    testError.value = errorHandle(err)
    logger.error('TestJobError', err)
    toast.add({
      title: err.message,
      color: 'error',
    })
  } finally {
    testJobLoading.value = false
    testJobStop.value = true
  }
}

async function savePrompt(enableFilter = false) {
  if (configWarning.value) {
    toast.add({ title: configWarning.value, color: 'warning' })
    return
  }
  if (!currentModelData.value) {
    toast.add({
      title: '请在右上角选择模型',
      color: 'warning',
    })
    return
  }
  conf.formData[props.data].model = currentModel.value
  conf.formData[props.data].prompt = message.value
  if (props.data === 'aiGreeting') {
    if (!automatic) {
      const draft = jsonClone(resumeDraft.value)
      draft.source = prepareResumeText(draft.source)
      conf.formData[props.data].resumeDraft = draft
    }
    if (automatic) conf.formData.aiGreeting.autoSupplementOnly = supplement.value
    else conf.formData.aiGreeting.supplementOnly = supplement.value
  }

  if (props.data === 'aiFiltering') {
    conf.formData[props.data].score = score.value
    conf.formData.aiFiltering.match = automatic
      ? {
          ...match,
          enabled: savedMatch?.enabled ?? false,
          useResume: savedMatch?.useResume ?? false,
        }
      : { ...match }
    if (enableFilter && matching.value) conf.formData.aiFiltering.enable = true
  }
  await conf.confSaving()
  show.value = false
}

const promptModelRef = useTemplateRef('promptModel')
const testModelRef = useTemplateRef('testModel')
</script>

<template>
  <UModal
    v-model:open="show"
    :title="formInfoData[data].label"
    :ui="{ content: 'sm:max-w-[70%]', body: 'flex flex-col gap-4' }"
    :dismissible="false"
  >
    <template #body>
      <div v-if="data === 'aiFiltering'" class="space-y-3">
        <div v-if="!automatic" class="flex flex-wrap gap-2">
          <UButton :variant="matching ? 'solid' : 'outline'" @click="match.enabled = true"
            >Ghost Job 评分</UButton
          >
          <UButton
            :variant="!matching ? 'solid' : 'outline'"
            color="neutral"
            @click="match.enabled = false"
            >原版加减分</UButton
          >
        </div>
        <div v-if="matching" class="space-y-3">
          <div class="flex flex-wrap items-center gap-3">
            <UFormField label="最低匹配分（0–100）">
              <UInputNumber v-model="match.threshold" :min="0" :max="100" :step="1" size="sm" />
            </UFormField>
            <span class="text-sm text-muted"
              >达到门槛可通过。明确排除、岗位描述缺失或评分异常时跳过。</span
            >
          </div>
          <UFormField label="求职方向与排除条件">
            <UTextarea v-model="match.requirement" class="w-full" :rows="7" />
          </UFormField>
          <div class="flex flex-wrap items-center gap-3">
            <UButton
              variant="link"
              size="sm"
              color="neutral"
              @click="
                () => {
                  match.requirement = defaultRequirement
                  match.threshold = defaultThreshold
                }
              "
            >
              恢复导入的六类方向和 {{ defaultThreshold }} 分门槛
            </UButton>
          </div>
          <p v-if="automatic" class="text-sm text-muted">
            自动模式仅使用选中的一份简历。点击「测试」可查看选择理由、评分和通过后的招呼语草稿。测试会调用配置的模型，不会投递。
          </p>
          <template v-else>
            <UCheckbox
              v-model="match.useResume"
              label="结合已确认简历"
              :disabled="!resume && !match.useResume"
            />
            <p class="text-sm text-muted">
              {{
                resume
                  ? '勾选后，评分时将已确认的简历资料（' +
                    resume.length +
                    ' 字）和岗位描述一起发给下方模型。'
                  : '当前仅按求职要求和岗位描述评分。可先在 AI 招呼语中确认并保存简历。'
              }}
            </p>
            <details v-if="match.useResume && resume" class="text-sm">
              <summary class="cursor-pointer">查看用于评分的简历资料</summary>
              <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words">{{ resume }}</pre>
            </details>
          </template>
        </div>
        <UFormField v-else label="过滤分数">
          <UInputNumber v-model="score" :min="-100" :max="100" size="sm" placeholder="请输入分数" />
        </UFormField>
      </div>
      <div class="w-full flex items-center justify-between" ref="promptModel">
        <span v-if="matching || automatic" class="font-medium">{{
          matching ? '评分模型' : '招呼语模型'
        }}</span>
        <div v-else class="flex gap-2">
          <UButton color="neutral"> 多对话模式 </UButton>
          <UButton color="primary" @click="addMessage"> 添加消息 </UButton>
        </div>
        <div class="flex gap-2">
          <UButton v-if="!matching && !automatic" color="info" @click="inputExample">
            填入示例值
          </UButton>
          <USelectMenu
            v-model="currentModel"
            :items="modelItems"
            labelKey="name"
            valueKey="key"
            placeholder="选择模型"
            :portal="promptModelRef?.parentElement ?? false"
            :avatar="{
              src: currentModelData?.data?.avatar,
              loading: 'lazy',
            }"
          >
          </USelectMenu>
        </div>
      </div>
      <p v-if="!modelItems.length" role="alert" class="text-warning">
        请先在 AI 页的「模型配置」添加模型。
      </p>
      <div v-if="data === 'aiGreeting'" class="space-y-1">
        <UCheckbox v-model="supplement" label="只写开场白后的补充段" />
        <p class="text-sm text-muted">
          前 30 字点明做过的相关工作，接着写简历中可核实的成果。不重复问候或自我介绍。 超过 80
          字时会再调用一次当前模型精简。如果仍不合格，就只保留 BOSS 的开场白。
        </p>
      </div>
      <p v-if="configWarning" role="alert" class="text-warning">{{ configWarning }}</p>
      <ResumePromptImport
        v-if="data === 'aiGreeting' && !automatic"
        v-model:draft="resumeDraft"
        :model="currentModelData"
        :active="show"
        @apply="applyResumePrompt"
      />
      <UButton
        v-if="beforeResumeImport"
        color="neutral"
        variant="outline"
        @click="undoResumeImport"
      >
        撤销本次简历替换
      </UButton>
      <template v-if="!matching && !automatic">
        <div v-pre>
          使用 {{}} 来渲染变量。
          <ULink
            to="https://github.com/Ocyss/boss-helper/blob/master/src/types/bossData.d.ts"
            target="_blank"
          >
            变量表
          </ULink>
          <br />
          推荐阅读
          <ULink to="https://langgptai.feishu.cn/wiki/RXdbwRyASiShtDky381ciwFEnpe" target="_blank">
            《LangGPT》
          </ULink>
          的提示词文档学习 ( 示例提示词写的并不好,欢迎AI大佬来提pr )
        </div>
        <div class="demo-dynamic space-y-3">
          <p v-if="data === 'aiGreeting'" class="text-sm text-muted">
            当前待发送模板共{{
              message.reduce((n, p) => n + p.content.length, 0)
            }}字（含岗位占位符，非token数）。下方消息为实际使用的版本；测试面板可查看替换岗位信息后的内容。
          </p>
          <div v-for="(item, index) in message" :key="index" class="flex items-start gap-2">
            <div class="flex flex-col gap-3 w-27.5">
              <USelectMenu
                v-model="item.role"
                :items="role"
                :portal="promptModelRef?.parentElement ?? false"
                :content="{ side: 'right' }"
              />
              <UButton
                color="error"
                variant="outline"
                @click.prevent="removeMessage(item)"
                class="w-full"
              >
                删除
              </UButton>
            </div>
            <UTextarea v-model="item.content" autoresize :rows="2" :maxrows="6" class="flex-1" />
          </div>
        </div>
      </template>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            show = false
          }
        "
      >
        关闭
      </UButton>
      <UButton
        color="neutral"
        variant="soft"
        @click="
          () => {
            testDialog = true
          }
        "
      >
        测试
      </UButton>
      <UButton
        :color="!automatic && matching && !conf.formData.aiFiltering.enable ? 'neutral' : 'primary'"
        :disabled="!!configWarning"
        @click="savePrompt()"
      >
        保存
      </UButton>
      <UButton
        v-if="!automatic && matching && !conf.formData.aiFiltering.enable"
        color="primary"
        :disabled="!!configWarning"
        @click="savePrompt(true)"
        >保存并启用评分</UButton
      >
    </template>
  </UModal>
  <USlideover
    v-model:open="testDialog"
    :title="matching ? '评分测试 · 不投递、不发消息' : '提示词测试 · 不发送给 HR'"
    :ui="{ content: 'max-w-lg' }"
  >
    <template #body>
      <details class="mb-4 rounded-lg border border-default p-3" :open="matching">
        <summary class="cursor-pointer font-medium">粘贴岗位描述测试</summary>
        <div class="space-y-2 mt-2">
          <p class="text-xs text-muted">无需切换岗位页面。点击「开始测试」时才调用所选模型。</p>
          <UInput v-model="pastedTitle" class="w-full" placeholder="岗位名称（选填）" />
          <UTextarea
            v-model="pastedJD"
            class="w-full"
            :rows="4"
            placeholder="粘贴岗位职责和任职要求"
          />
          <UButton
            size="sm"
            variant="soft"
            :disabled="!pastedJD.trim() || testJobLoading || addingJobs"
            @click="addPastedJob"
            >加入测试</UButton
          >
        </div>
      </details>
      <div class="flex flex-wrap gap-2 mb-4" ref="testModel">
        <UButton
          :loading="addingJobs"
          :disabled="testJobLoading"
          @click="addTestJob(1)"
          color="neutral"
        >
          从页面添加1个岗位
        </UButton>
        <UButton
          :loading="addingJobs"
          :disabled="testJobLoading"
          @click="addTestJob(4)"
          color="neutral"
        >
          从页面添加4个岗位
        </UButton>
        <UButton
          :loading="addingJobs"
          :disabled="testJobLoading"
          @click="addTestJob(10)"
          color="neutral"
        >
          从页面添加10个岗位
        </UButton>
      </div>
      <p v-if="testError" role="alert" class="mb-4 text-error whitespace-pre-wrap break-words">
        {{ testError }}
      </p>
      <p class="mb-4 text-sm text-muted">
        结果会展开在岗位下方。每次测试都会重新评估列表内所有岗位。
        <UButton
          v-if="testData.length"
          color="neutral"
          variant="link"
          size="xs"
          :disabled="testJobLoading || addingJobs"
          @click="
            () => {
              testData.splice(0)
              testExpanded = {}
            }
          "
          >清空测试列表</UButton
        >
      </p>
      <div class="overflow-auto">
        <UTable
          v-model:expanded="testExpanded"
          :data="testData"
          :get-row-id="(row: TestData) => row.key"
          :columns="testTableColumns"
          :ui="{ tr: 'data-[expanded=true]:bg-elevated/40' }"
        >
          <template #expanded="{ row }">
            <div class="test-content-wrapper">
              <p v-if="automatic" class="font-medium mb-2">{{ autoSummary(row.original.job) }}</p>
              <details v-if="data === 'aiGreeting' || matching" class="mb-3 text-sm">
                <summary class="cursor-pointer">
                  查看当前模板发给此岗位的内容（{{
                    previewJobPrompt(row.original.job).reduce((n, p) => n + p.content.length, 0)
                  }}字）
                </summary>
                <div v-for="(part, index) in previewJobPrompt(row.original.job)" :key="index">
                  <strong>{{ part.role }}</strong>
                  <pre class="max-h-64 overflow-auto whitespace-pre-wrap break-words">{{
                    part.content
                  }}</pre>
                </div>
              </details>
              <p v-if="row.original.loading" role="status">正在请求模型，等待生成结果…</p>
              <p v-else-if="!testDataContent[row.original.key]?.length">
                尚无测试结果，请点击下方“开始测试”。
              </p>
              <div class="test-content-list">
                <div
                  v-for="(item, index) in (testDataContent[row.original.key] ?? []).slice(-3)"
                  :key="`${row.original.key}-${item.time}-${index}`"
                  class="test-content-item"
                >
                  <div class="test-content-time">
                    {{ item.time }}
                  </div>
                  <div
                    v-if="item.error"
                    role="alert"
                    class="text-error whitespace-pre-wrap break-words"
                  >
                    生成失败：{{ item.error }}
                  </div>

                  <div
                    v-if="item.reasoning_content"
                    class="test-content-reasoning-content"
                    :title="item.reasoning_content"
                  >
                    {{ item.reasoning_content }}
                  </div>
                  <div class="test-content-content whitespace-pre-wrap" :title="item.content">
                    {{ item.content }}
                  </div>
                </div>
              </div>
            </div>
          </template>
        </UTable>
      </div>
    </template>
    <template #footer="{ close }">
      <UButton color="neutral" variant="outline" @click="close"> 取消 </UButton>
      <UButton
        color="primary"
        :disabled="addingJobs || (testJobLoading && testJobStop)"
        @click="testJob"
      >
        {{
          testJobLoading && testJobStop
            ? '等待当前请求结束'
            : testJobStop
              ? '开始测试'
              : '停止后续测试'
        }}
      </UButton>
    </template>
  </USlideover>
</template>
