import { storage } from '#imports'
import { defaultFormData } from '@/composables/conf/info'
import { modelPair } from '@/composables/useApplying/autoMatch'
import type { FormData } from '@/types/formData'
import { readAutoState, setAutoState, selectResume, type ResumePool } from '@/utils/autoResume'
import deepmerge from '@/utils/deepmerge'
import { defaultThreshold } from '@/utils/jobMatch'
import { confirmedResume } from '@/utils/jobMatch'
import {
  currentPresetKey,
  importResumes,
  listPresets,
  presetKey,
  type LocalPresets,
} from '@/utils/resumePresets'

const db: LocalPresets = {
  async read<T>(key: `local:${string}`, fallback: T) {
    return (await storage.getItem<T>(key)) ?? fallback
  },
  write(key, value) {
    return storage.setItem(key, value)
  },
}
const button = document.querySelector<HTMLButtonElement>('#select')!
const files = document.querySelector<HTMLInputElement>('#files')!
const items = document.querySelector<HTMLUListElement>('#items')!
const notice = document.querySelector<HTMLElement>('#notice')!
const status = document.querySelector<HTMLElement>('#status')!

const toggle = document.querySelector<HTMLButtonElement>('#switch')!
const tryPanel = document.querySelector<HTMLElement>('#try')!
const errors = document.querySelector<HTMLElement>('#route-errors')!
const paper = document.querySelector<HTMLTextAreaElement>('#jd')!
const job = document.querySelector<HTMLInputElement>('#job')!
const result = document.querySelector<HTMLElement>('#result')!
let pool: ResumePool | undefined
let activeMode = false
function preview() {
  if (!pool || !paper.value.trim()) {
    result.textContent = '请填写岗位描述。'
    return
  }
  try {
    result.textContent = selectResume(pool, {
      jobName: job.value,
      jobDescription: paper.value,
    }).summary
  } catch (e) {
    result.textContent = e instanceof Error ? e.message : '请检查岗位描述。'
  }
}
paper.oninput = job.oninput = preview
for (const [id, title, desc] of [
  [
    'dev',
    'Agent 开发实习生',
    '使用 Python 和 FastAPI 开发智能体服务，完成工具调用、RAG 和数据库接口联调。',
  ],
  [
    'eval',
    '大模型评测实习生',
    '构建评测集，设计评分标准，编写自动化评测脚本，分析 bad case 并完成错误归因。',
  ],
  ['pm', 'AI 产品实习生', '进行用户访谈，梳理需求并撰写 PRD，绘制产品原型，跟进功能验收。'],
] as const) {
  document.getElementById(id)!.onclick = () => {
    job.value = title
    paper.value = desc
    preview()
  }
}
toggle.onclick = async () => {
  toggle.disabled = true
  try {
    await setAutoState(db, !activeMode)
    await refresh()
  } catch (e) {
    errors.textContent = e instanceof Error ? e.message : '无法切换简历选择方式。'
  } finally {
    toggle.disabled = false
  }
}

async function refresh() {
  const active = await db.read(currentPresetKey, 'default')
  const presets = await listPresets(db)
  const state = await readAutoState(db)
  activeMode = state.enabled
  pool = state.enabled ? state.pool : undefined
  const base = deepmerge<FormData>(defaultFormData, await db.read(presetKey(active), {}))
  const models =
    (await storage.getItem<Array<{ key: string; data?: { model?: string; api_key?: string } }>>(
      'local:conf-model',
    )) ?? []
  const pair = modelPair(base, models)
  const ready = [pair.filter, pair.greeting].every(
    (key) => !!key && models.some((m) => m.key === key && m.data?.api_key),
  )
  document.getElementById('state')!.textContent = state.enabled
    ? pool
      ? '自动选择已启用'
      : '自动选择需要检查'
    : '当前为手动选择'
  document.getElementById('mode')!.textContent = state.enabled
    ? '按职责比较开发、测评和产品三份简历，用选中的一份评估岗位。达到 ' +
      (base.aiFiltering.match?.threshold ?? defaultThreshold) +
      ' 分且未命中排除项后，用同一份生成招呼语。' +
      (base.aiGreeting.autoSupplementOnly !== false
        ? '只写第二段，前 30 字点明做过的相关工作，优先写具体成果，超过 80 字自动精简。'
        : '')
    : '启用后，按每个岗位的 JD 在三份简历中自动选择，并使用 Ghost Job 评分。'
  document.getElementById('model-status')!.textContent =
    (ready ? '评分和招呼语模型已配置。' : '请在 Boss Helper 的 AI 页检查评分和招呼语模型。') +
    (base.aiGreeting.enable ? '已开启投递后发送 AI 招呼语。' : 'AI 招呼语只生成草稿。') +
    ' 回到 BOSS 岗位页面后刷新一次即可应用。'
  errors.textContent = state.enabled ? (state.error ?? '') : ''
  toggle.textContent = state.enabled ? '改为手动选择' : '启用自动选择'
  toggle.className = state.enabled ? 'off' : ''
  toggle.disabled = false
  tryPanel.hidden = !pool
  preview()
  const rows: HTMLElement[] = []
  let count = 0
  for (const preset of presets) {
    const saved = await db.read<FormData | null>(presetKey(preset.value), null)
    const source = saved?.aiGreeting?.resumeDraft?.source ?? ''
    const text = confirmedResume(saved?.aiGreeting?.prompt ?? [])
    const row = document.createElement('li')
    const name = document.createElement('strong')
    name.textContent =
      preset.label +
      (pool && Object.values(pool).some((item) => item.id === preset.value)
        ? ' · 自动选择'
        : preset.value === active
          ? ' · 当前配置'
          : '')
    const sub = document.createElement('span')
    if (source && text) {
      count++
      sub.textContent =
        '正文 ' +
        source.length +
        ' 字 · ' +
        (saved?.aiFiltering?.match?.useResume ? '评分与招呼语共用' : '招呼语已关联')
    } else sub.textContent = source ? '简历草稿' : '普通预设'
    row.append(name, sub)
    rows.push(row)
  }
  items.replaceChildren(...rows)
  status.textContent = '本机已保存 ' + count + ' 份可用简历'
}

function fail(e: unknown) {
  notice.className = 'error'
  notice.textContent = e instanceof Error ? e.message : '无法读取本机配置。'
}
button.onclick = () => files.click()
files.onchange = async () => {
  const selected = Array.from(files.files ?? [])
  if (!selected.length || button.disabled) return
  button.disabled = true
  notice.className = ''
  notice.textContent = '正在本机解析 ' + selected.length + ' 份简历…'
  try {
    const active = await db.read(currentPresetKey, 'default')
    const base = deepmerge<FormData>(defaultFormData, await db.read(presetKey(active), {}))
    const result = await importResumes(selected, base, db)
    await refresh()
    notice.textContent =
      '已导入 ' +
      result.imported.length +
      ' 份，已存在 ' +
      result.existing.length +
      ' 份。当前配置未切换。'
  } catch (e) {
    fail(e)
  } finally {
    button.disabled = false
    files.value = ''
  }
}
refresh()
  .then(() => {
    notice.textContent = ''
    button.disabled = false
  })
  .catch(fail)
