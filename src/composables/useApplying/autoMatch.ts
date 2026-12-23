import type { ChatModel } from '@/composables/useModel/chatModel'
import type { FormData } from '@/types/formData'
import { selectResume, type ResumePool } from '@/utils/autoResume'
import {
  defaultRequirement,
  defaultThreshold,
  greetingPrompt,
  matchDecision,
  matchPrompt,
  matchSettingsError,
  type MatchSettings,
} from '@/utils/jobMatch'
import { finishSupplement } from '@/utils/supplement'

import type { WorkflowData } from './type'

export function resumeSettings(settings?: MatchSettings): MatchSettings {
  return {
    enabled: true,
    useResume: true,
    threshold: settings?.threshold ?? defaultThreshold,
    requirement: settings?.requirement ?? defaultRequirement,
  }
}

export function modelPair(
  config: Pick<FormData, 'aiFiltering' | 'aiGreeting'>,
  models: { key: string }[],
) {
  const fallback = models.length === 1 ? models[0]?.key : undefined
  const filter = config.aiFiltering.model || config.aiGreeting.model || fallback
  return { filter, greeting: config.aiGreeting.model || filter }
}

export function prepareAutoReview(
  chat: Pick<ChatModel, 'createAgent' | 'chat'>,
  pool: ResumePool,
  settings: MatchSettings,
  models: { filter?: string; greeting?: string },
  supplement: boolean,
  preview = false,
) {
  const match = resumeSettings(settings)
  const problem = matchSettingsError(match, pool.development.text)
  if (problem) throw new Error(problem)
  if (
    !chat.createAgent({ enable: true, model: models.filter, prompt: [] }, 'filtering', {
      json: true,
    })
  )
    throw new Error('请在 AI 页配置并选择评分模型。')
  if (!chat.createAgent({ enable: true, model: models.greeting, prompt: [] }, 'greetings'))
    throw new Error('请在 AI 页配置并选择招呼语模型。')

  return async (data: WorkflowData<any, any>, stopped: () => boolean = () => false) => {
    // One immutable selection and one JD snapshot per job, including parallel previews.
    const snapshot = { ...data, jobData: { ...data.jobData } }
    const picked = selectResume(pool, snapshot.jobData)
    const { candidate, summary } = picked
    const scorePrompt = matchPrompt(match, candidate.text)
    const greeting = greetingPrompt(candidate.prompt, supplement)
    const result = await chat.chat('filtering', snapshot, {
      disableMessages: preview,
      prompt: scorePrompt,
    })
    const decision = matchDecision(await result.text, match.threshold)
    const message = summary + '\n' + decision.message
    if (!decision.pass || stopped()) return { decision, message, label: candidate.label, text: '' }
    const generated = await chat.chat('greetings', snapshot, {
      disableMessages: preview,
      prompt: greeting,
    })
    const text = (await generated.text)?.trim()
    if (!text) throw new Error(candidate.label + '未生成有效的招呼语，已跳过。')
    const changed = () =>
      data.jobData.key !== snapshot.jobData.key ||
      data.jobData.jobDescription !== snapshot.jobData.jobDescription ||
      data.jobData.jobName !== snapshot.jobData.jobName
    if (changed()) throw new Error('生成期间岗位已变化，已跳过，避免错用简历。')
    if (supplement) {
      const checked = await finishSupplement({
        raw: text,
        job: snapshot.jobData,
        resume: candidate.text,
        prompt: greeting,
        stopped,
        preview,
        rewrite: async (prompt) =>
          (await chat.chat('greetings', snapshot, { disableMessages: preview, prompt })).text,
      })
      if (changed()) throw new Error('精简期间岗位已变化，已跳过，避免错用简历。')
      return {
        decision,
        message: [message, checked.note, checked.reason].filter(Boolean).join('\n'),
        label: candidate.label,
        text: checked.text,
        omitted: !checked.text,
      }
    }
    return { decision, message, label: candidate.label, text }
  }
}
