import type { FormData } from '@/types/formData'
import { buildCandidatePrompt, createResumeDraft, prepareResumeText, type CandidateProfile, type ProfileSection } from './candidateProfile'
import { defaultRequirement, defaultThreshold, confirmedResume } from './jobMatch'
import { extractResumeFile } from './resumeFile'
import { jsonClone } from './deepmerge'

export const currentPresetKey = 'local:FormDataPrese'
export const allPresetsKey = 'local:FormDataPreses'
export const presetKey = (id: string) => ('local:web-geek-job-FormData' + (id === 'default' ? '' : '-' + id)) as `local:${string}`
export type Preset = { value: string; label: string }
export interface LocalPresets {
  read<T>(key: `local:${string}`, fallback: T): Promise<T>
  write(key: `local:${string}`, value: unknown): Promise<unknown>
}

export function resumeLabel(filename: string, text: string) {
  const name = filename.replace(/\.[^.]+$/, '').trim()
  if (/测评|评测|evaluation/i.test(name)) return 'AI 测评岗'
  if (/产品/.test(name)) return 'AI 产品岗'
  if (/开发|工程师|后端|全栈/.test(name) || /AI\s*开发实习生/.test(text)) return 'AI 开发岗'
  return name || '简历'
}

const headings: Record<string, ProfileSection> = {
 '基本信息':'basic', '教育经历':'education', '教育背景':'education', '工作经历':'work', '实习经历':'work',
 '项目经历':'projects', '个人项目经历':'projects', '项目经验':'projects', '专业技能':'skills','技能清单':'skills','个人优势':'skills',
}

// Keep each source section intact. No model calls, inferred accomplishments or availability.
export function draftFromFile(raw: string) {
  const draft = createResumeDraft()
  const cleaned = prepareResumeText(raw).split('\n')
    .filter(line => !/^(?:点击这里[：:]?\s*个人作品集|在线演示（访客版）|项目仓库\s*[：:]\s*)$/.test(line))
    .join('\n')
  if (!cleaned.trim()) throw new Error('没有可用的简历正文。')
  const profile: CandidateProfile = {basic:[],education:[],work:[],projects:[],skills:[],questions:[]}
  let section: ProfileSection = 'basic'
  let block: string[] = []
  function flush() {
    if (!block.length) return
    const source = block.join('\n')
    profile[section].push({text:source,source})
    block=[]
  }
  for (const line of cleaned.split('\n')) {
    const heading = line.replace(/[：:\s]/g,'')
    const next = Object.hasOwn(headings, heading) ? headings[heading] : undefined
    if (next) {
      flush()
      section = next
      if (heading === '个人优势') block.push(line)
    } else block.push(line)
  }
  flush()
  draft.preferences = {target:'',days:'',duration:'',arrival:''}
  draft.source = cleaned
  draft.organizedSource = cleaned
  draft.profile = profile
  draft.promptMode = 'full'
  return draft
}

export function resumeConfig(base: FormData, raw: string): FormData {
  const config = jsonClone(base)
  const draft = draftFromFile(raw)
  const prompt = buildCandidatePrompt(draft)
  config.aiGreeting = { enable: false, model:base.aiGreeting.model, prompt, resumeDraft:draft,
    supplementOnly:base.aiGreeting.supplementOnly ?? false }
  config.aiFiltering = { ...config.aiFiltering, enable:false,
    model: base.aiFiltering.model || base.aiGreeting.model,
    match: {enabled:true, useResume:true,
      threshold:base.aiFiltering.match?.threshold ?? defaultThreshold,
      requirement:base.aiFiltering.match?.requirement || defaultRequirement } }
  config.customGreeting = { ...config.customGreeting, value:'', enable:false }
  config.aiReply.enable=false
  return config
}

export async function listPresets(db: LocalPresets) {
  return db.read<Preset[]>(allPresetsKey,[{label:'默认配置',value:'default'}])
}

export async function importResumes(files: File[], base: FormData, db: LocalPresets) {
  if (!files.length) throw new Error('请选择简历文件。')
  const jobs: {label: string; config: FormData}[] = []
  // Parse one by one because PDF.js uses a shared worker. Finish parsing before committing.
  for (const file of files) {
    try {
      const text = await extractResumeFile(file)
      const config = resumeConfig(base,text)
      jobs.push({label:resumeLabel(file.name,text),config})
    } catch (e) {
      throw new Error(file.name + '：' + (e instanceof Error ? e.message : String(e)))
    }
  }
  const presets = await listPresets(db)
  const sources = new Map<string, Preset>()
  for (const item of presets) {
    const config = await db.read<FormData | null>(presetKey(item.value),null)
    const source = config?.aiGreeting?.resumeDraft?.source
    if (source && confirmedResume(config!.aiGreeting.prompt)) sources.set(source,item)
  }
  const imported: Preset[] = []
  const existing: Preset[] = []
  for (const {label,config} of jobs) {
    const source = config.aiGreeting.resumeDraft!.source
    const duplicate = sources.get(source)
    if (duplicate) {existing.push(duplicate); continue}
    let unique=label
    let index=2
    while (presets.some(p=>p.label===unique)) unique=label+' ('+(index++)+')'
    const item = {label:unique,value:'resume-'+crypto.randomUUID()}
    const key = presetKey(item.value)
    await db.write(key,config)
    const check = await db.read<FormData|null>(key,null)
    if (check?.aiGreeting?.resumeDraft?.source !== source || !confirmedResume(check.aiGreeting.prompt))
      throw new Error('未能验证简历存储，请稍后重试。')
    imported.push(item)
    presets.push(item)
    sources.set(source,item)
  }
  if(imported.length) {
    const latest = await listPresets(db)
    await db.write(allPresetsKey,[...latest,...imported])
  }
  const saved = await listPresets(db)
  if (imported.some(x=>!saved.some(y=>y.value===x.value))) throw new Error('简历索引保存未成功。')
  return { imported,existing, presets:saved }
}
