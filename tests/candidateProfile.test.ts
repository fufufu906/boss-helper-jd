import { describe, expect, test } from 'bun:test'

import { renderTemplate } from '../src/utils/ai'
import {
  buildCandidatePrompt,
  applyOrganizedProfile,
  createResumeDraft,
  parseCandidateProfile,
  prepareResumeText,
  profileToText,
  compactIsCurrent,
} from '../src/utils/candidateProfile'
import {
  organizeResume,
  summarizeResumeProfile,
  CompactDraftError,
} from '../src/utils/organizeResume'

const source = `测试候选人
2023.09 - 2027.06 网络空间安全本科在读
个人项目：研究助手，使用 Python、LangGraph、FastAPI。
SQLite 本地模拟测试中，10次进程中断全部恢复；平均恢复耗时1.863秒。`
const profile = () => ({
  basic: [{ text: '测试候选人', source: '测试候选人' }],
  education: [
    {
      text: '网络空间安全本科在读，2023.09 - 2027.06。',
      source: '2023.09 - 2027.06 网络空间安全本科在读',
    },
  ],
  work: [],
  projects: [
    {
      text: '研究助手（个人项目）：使用Python、LangGraph、FastAPI。',
      source: '个人项目：研究助手，使用 Python、LangGraph、FastAPI。',
    },
    {
      text: 'SQLite本地模拟测试：10次进程中断全部恢复；平均恢复耗时1.863秒。',
      source: 'SQLite 本地模拟测试中，10次进程中断全部恢复；平均恢复耗时1.863秒。',
    },
  ],
  skills: [],
  questions: ['请核对目前是否仍然在读。'],
})
const config = { base_url: 'https://model.invalid/v1', api_key: 'test-only', model: 'mock-chat' }
const response = (content: string, finishReason = 'stop') =>
  new Response(
    JSON.stringify({
      id: 'test',
      object: 'chat.completion',
      created: 1,
      model: 'mock-chat',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
    { headers: { 'content-type': 'application/json' } },
  )

describe('candidate profile', () => {
  test('cleans contacts and PDF spacing while retaining technical facts and metric scope', () => {
    const raw = `${source}\n手机：(+86) 138 0013 8000 | 邮箱：candidate@example.com\nGitHub：github.com/example/project\n清 洗 3,104 条 CRM 记 录\n技术：Node.js · Vue 3 · TF-IDF\n测试候选人`
    const cleaned = prepareResumeText(raw)
    expect(cleaned).not.toMatch(/138|candidate@|github\.com|手机|邮箱/)
    expect(cleaned).toContain('清洗 3,104 条 CRM 记录')
    expect(cleaned).toContain('Node.js · Vue 3 · TF-IDF')
    expect(cleaned).toContain('2023.09 - 2027.06')
    expect(cleaned).toContain('SQLite 本地模拟测试中，10次进程中断全部恢复；平均恢复耗时1.863秒。')
    expect(cleaned.match(/测试候选人/g)?.length).toBe(1)
    expect(prepareResumeText(cleaned)).toBe(cleaned)
  })
  test('accepts anchored facts but rejects fabricated quotes and malformed output', () => {
    expect(
      parseCandidateProfile('```json\n' + JSON.stringify(profile()) + '\n```', source).projects,
    ).toHaveLength(2)
    const bad = profile()
    bad.projects[0].source = '曾在大厂担任三年算法工程师'
    expect(() => parseCandidateProfile(JSON.stringify(bad), source)).toThrow('原文证据无法')
    expect(() => parseCandidateProfile('不是JSON', source)).toThrow('有效JSON档案')
    expect(() => parseCandidateProfile('{}', source)).toThrow('格式不正确')
  })
  test('restores evidence locally from line spans and rejects invalid line references', () => {
    const value = {
      basic: [],
      education: [],
      work: [],
      skills: [],
      questions: [],
      projects: [
        {
          text: '研究助手（个人项目）：Python、LangGraph、FastAPI；本地模拟测试中10次中断全部恢复。',
          sourceStart: 3,
          sourceEnd: 4,
        },
      ],
    }
    const parsed = parseCandidateProfile(JSON.stringify(value), source)
    expect(parsed.projects[0].source).toBe(source.split('\n').slice(2, 4).join('\n'))
    for (const [start, end] of [
      [0, 1],
      [3, 2],
      [1, 99],
      [1.5, 2],
    ]) {
      value.projects[0].sourceStart = start
      value.projects[0].sourceEnd = end
      expect(() => parseCandidateProfile(JSON.stringify(value), source)).toThrow('行号无效')
    }
  })
  test('accepts optional or object-form questions without loosening fact evidence checks', () => {
    expect(
      parseCandidateProfile(JSON.stringify({ ...profile(), questions: null }), source).questions,
    ).toEqual([])
    expect(
      parseCandidateProfile(
        JSON.stringify({
          ...profile(),
          questions: [{ question: '核对毕业时间' }, { text: '核对项目时间' }],
        }),
        source,
      ).questions,
    ).toEqual(['核对毕业时间', '核对项目时间'])
    expect(() =>
      parseCandidateProfile(JSON.stringify({ ...profile(), questions: [42] }), source),
    ).toThrow('待确认')
  })
  test('extracts an explicit target with evidence and clears an old automatic target when absent', () => {
    const text = 'AI Agent 开发实习生 / AI 应用开发实习生'
    const withTarget = source + '\n求职意向：' + text
    const parsed = parseCandidateProfile(
      JSON.stringify({ ...profile(), target: { text, sourceStart: 5, sourceEnd: 5 } }),
      withTarget,
    )
    const draft = createResumeDraft()
    expect(draft.preferences.target).toBe('')
    draft.source = withTarget
    applyOrganizedProfile(draft, parsed, withTarget)
    expect(draft.preferences.target).toBe(text)
    expect(buildCandidatePrompt(draft, 'full')[1].content).toContain('求职方向：' + text)
    applyOrganizedProfile(draft, parseCandidateProfile(JSON.stringify(profile()), source), source)
    expect(draft.preferences.target).toBe('')
    expect(() =>
      parseCandidateProfile(
        JSON.stringify({
          ...profile(),
          target: { text: '大模型算法专家', sourceStart: 3, sourceEnd: 3 },
        }),
        source,
      ),
    ).toThrow('直接摘自')
  })
  test('preserves manual direction and migrates the old hard-coded default', () => {
    const draft = createResumeDraft()
    draft.preferences.target = 'Java开发实习'
    draft.targetMode = 'manual'
    applyOrganizedProfile(draft, profile(), source)
    expect(draft.preferences.target).toBe('Java开发实习')
    delete draft.targetMode
    applyOrganizedProfile(draft, profile(), source)
    expect(draft.preferences.target).toBe('Java开发实习')
    delete draft.targetMode
    draft.preferences.target = 'AI Agent开发实习、AI应用开发实习'
    applyOrganizedProfile(draft, profile(), source)
    expect(draft.preferences.target).toBe('')
  })
  test('retains separate experiences and scoped results; excludes questions and evidence metadata from prompts', () => {
    const draft = createResumeDraft()
    draft.source = draft.organizedSource = prepareResumeText(source)
    draft.profile = parseCandidateProfile(JSON.stringify(profile()), draft.source)
    const p = buildCandidatePrompt(draft, 'full')
    expect(p.map((item) => item.role)).toEqual(['system', 'user'])
    expect(p[1].content).toContain('研究助手（个人项目）')
    expect(p[1].content).toContain('SQLite本地模拟测试')
    expect(p[1].content).toContain('每周出勤：5天')
    expect(p[1].content).not.toContain('请核对目前')
    expect(p[1].content).not.toContain('source')
    expect(
      renderTemplate(p[1].content, {
        jobData: { jobName: 'Java实习生', brand: { name: '示例公司' } },
      }),
    ).toContain('岗位名称：Java实习生')
    draft.source += '\n新增经历'
    expect(() => buildCandidatePrompt(draft)).toThrow('简历已修改')
    expect(() => buildCandidatePrompt(createResumeDraft())).toThrow('先整理')
  })
  test('sanitizes human edits and treats resume template syntax literally', () => {
    const draft = createResumeDraft()
    draft.source = draft.organizedSource = prepareResumeText(source)
    draft.profile = profile()
    draft.profile.basic[0].text += '\n邮箱：candidate@example.com\n字面量 {{ jobData.secret }}'
    const rendered = renderTemplate(buildCandidatePrompt(draft, 'full')[1].content, {
      jobData: { secret: 'DO_NOT_INSERT' },
    })
    expect(rendered).not.toContain('candidate@example.com')
    expect(rendered).not.toContain('DO_NOT_INSERT')
    const empty = profile()
    for (const key of ['basic', 'education', 'work', 'projects', 'skills'] as const) empty[key] = []
    expect(() => profileToText(empty)).toThrow('没有可用于')
  })
})

describe('resume model request (mock transport only)', () => {
  test('automatically shortens an oversized summary once using the original facts', async () => {
    const requests: any[] = []
    const progress: string[] = []
    const transport = (async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)))
      return response(
        requests.length === 1 ? '长'.repeat(1200) : '研究助手（个人项目）：Python与LangGraph。',
      )
    }) as typeof fetch
    const text = await summarizeResumeProfile(
      source,
      config,
      new AbortController().signal,
      transport,
      (m) => progress.push(m),
    )
    expect(text).toContain('个人项目')
    expect(requests).toHaveLength(2)
    expect(requests[1].messages[0].content).toContain('1200')
    expect(requests[1].messages[1]).toEqual(requests[0].messages[1])
    expect(progress[0]).toContain('再压缩一次')
  })
  test('retains the shortest complete draft after bounded compression without cutting sentences', async () => {
    let calls = 0
    const draftText = '完整内容。'.repeat(220)
    const transport = (async () => {
      calls++
      return response(calls === 1 ? draftText + '其他内容。'.repeat(100) : draftText)
    }) as typeof fetch
    try {
      await summarizeResumeProfile(source, config, new AbortController().signal, transport)
      throw new Error('Expected a retained draft')
    } catch (error) {
      expect(error).toBeInstanceOf(CompactDraftError)
      expect((error as CompactDraftError).draftText).toBe(draftText)
    }
    expect(calls).toBe(2)
  })
  test('keeps a complete oversized draft if the retry is truncated but never saves truncated text', async () => {
    let calls = 0
    const draftText = '字'.repeat(1200)
    const transport = (async () => {
      calls++
      return calls === 1 ? response(draftText) : response('不完整', 'length')
    }) as typeof fetch
    try {
      await summarizeResumeProfile(source, config, new AbortController().signal, transport)
    } catch (error) {
      expect((error as CompactDraftError).draftText).toBe(draftText)
    }
    expect(calls).toBe(2)
  })
  test('canceling automatic compression prevents its second request', async () => {
    const controller = new AbortController()
    let calls = 0
    const transport = (async () => {
      calls++
      return response('字'.repeat(1200))
    }) as typeof fetch
    await expect(
      summarizeResumeProfile(source, config, controller.signal, transport, () =>
        controller.abort(),
      ),
    ).rejects.toThrow()
    expect(calls).toBe(1)
  })
  test('compact and full modes keep independent contents and reject stale summaries', () => {
    const draft = createResumeDraft()
    draft.source = draft.organizedSource = prepareResumeText(source)
    draft.profile = profile()
    expect(draft.promptMode).toBe('compact')
    expect(() => buildCandidatePrompt(draft)).toThrow('精简档案尚未生成')
    const full = buildCandidatePrompt(draft, 'full')
    const fullSnapshot = JSON.stringify(draft.profile)
    draft.compact = {
      text: '研究助手（个人项目）：使用Python、LangGraph、FastAPI。',
      basedOn: profileToText(draft.profile),
    }
    const compact = buildCandidatePrompt(draft)
    expect(compact[1].content).not.toContain('1.863')
    expect(full[1].content).toContain('1.863')
    expect(compact[0].content.length).toBeLessThan(full[0].content.length)
    expect(compact[0].content).toContain('不跨项目')
    expect(compact[1].content).toContain('{{ jobData.jobDescription }}')
    const restored = JSON.parse(JSON.stringify(draft))
    expect(buildCandidatePrompt(restored)).toEqual(compact)
    expect(JSON.stringify(draft.profile)).toBe(fullSnapshot)
    draft.preferences.days = '4天'
    expect(compactIsCurrent(draft)).toBe(true)
    expect(buildCandidatePrompt(draft)[1].content).toContain('4天')
    draft.profile.projects[0].text += '新增修改'
    expect(compactIsCurrent(draft)).toBe(false)
    expect(() => buildCandidatePrompt(draft)).toThrow('完整档案已修改')
    expect(buildCandidatePrompt(draft, 'full')[1].content).toContain('新增修改')
  })
  test('generates a reusable compact text and rejects truncated or excessive summaries', async () => {
    let calls = 0
    const transport = (async () => {
      calls++
      return response('研究助手（个人项目）：Python与LangGraph。')
    }) as typeof fetch
    const summary = await summarizeResumeProfile(
      profileToText(profile()),
      config,
      new AbortController().signal,
      transport,
    )
    expect(summary).toContain('个人项目')
    expect(calls).toBe(1)
    await expect(
      summarizeResumeProfile(source, config, new AbortController().signal, (async () =>
        response('未完成', 'length')) as typeof fetch),
    ).rejects.toThrow('截断')
    await expect(
      summarizeResumeProfile(source, config, new AbortController().signal, (async () =>
        response('字'.repeat(1001))) as typeof fetch),
    ).rejects.toThrow('1000')
  })
  test('uses selected chat model and sends cleaned text only', async () => {
    let requestBody: any
    let url = ''
    const transport = (async (input, init) => {
      url = String(input)
      requestBody = JSON.parse(String(init?.body))
      return response(JSON.stringify(profile()))
    }) as typeof fetch
    const result = await organizeResume(
      source + '\n邮箱：candidate@example.com',
      config,
      new AbortController().signal,
      transport,
    )
    expect(url).toBe('https://model.invalid/v1/chat/completions')
    expect(requestBody.model).toBe('mock-chat')
    expect(requestBody.thinking).toBeUndefined()
    expect(requestBody.max_tokens).toBe(8192)
    expect(JSON.stringify(requestBody.messages)).toContain('1|测试候选人')
    expect(JSON.stringify(requestBody.messages)).not.toContain('candidate@example.com')
    expect(result.source).toBe(prepareResumeText(source))
    expect(result.profile.projects).toHaveLength(2)
  })
  test('disables thinking only on the official DeepSeek organizer endpoint', async () => {
    let requestBody: any
    const transport = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body))
      return response(JSON.stringify(profile()))
    }) as typeof fetch
    await organizeResume(
      source,
      { ...config, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
      new AbortController().signal,
      transport,
    )
    expect(requestBody.thinking).toEqual({ type: 'disabled' })
    expect(requestBody.model).toBe('deepseek-flash')
    await organizeResume(
      source,
      { ...config, base_url: 'https://api.deepseek.com.example.invalid/v1' },
      new AbortController().signal,
      transport,
    )
    expect(requestBody.thinking).toBeUndefined()
  })
  test('reports HTTP and truncated JSON failures instead of creating a partial profile', async () => {
    let unauthorizedCalls = 0
    const unauthorized = (async () => {
      unauthorizedCalls++
      return new Response(JSON.stringify({ error: { message: 'test unauthorized' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    await expect(
      organizeResume(source, config, new AbortController().signal, unauthorized),
    ).rejects.toThrow()
    expect(unauthorizedCalls).toBe(1)
    let calls = 0
    const truncated = (async () => {
      calls++
      return response('{', 'length')
    }) as typeof fetch
    await expect(
      organizeResume(source, config, new AbortController().signal, truncated),
    ).rejects.toThrow('长度限制')
    expect(calls).toBe(2)
  })
  test('retries truncation once with a compact instruction and returns only complete validated JSON', async () => {
    const requests: any[] = []
    const progress: string[] = []
    const transport = (async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)))
      return requests.length === 1
        ? response('{"basic":[', 'length')
        : response(
            JSON.stringify({
              basic: [{ text: '测试候选人', sourceStart: 1, sourceEnd: 1 }],
              education: [],
              work: [],
              projects: [],
              skills: [],
              questions: [],
            }),
          )
    }) as typeof fetch
    const result = await organizeResume(
      source,
      config,
      new AbortController().signal,
      transport,
      (m) => progress.push(m),
    )
    expect(requests).toHaveLength(2)
    expect(requests[1].messages[0].content).toContain('本次使用精简格式')
    expect(requests[1].messages[1]).toEqual(requests[0].messages[1])
    expect(result.profile.basic[0].source).toBe('测试候选人')
    expect(progress).toHaveLength(1)
  })
  test('cancellation between attempts prevents the retry', async () => {
    let calls = 0
    const controller = new AbortController()
    const transport = (async () => {
      calls++
      return response('{', 'length')
    }) as typeof fetch
    await expect(
      organizeResume(source, config, controller.signal, transport, () => controller.abort()),
    ).rejects.toThrow()
    expect(calls).toBe(1)
  })
  test('aborts an active request without returning a late profile', async () => {
    const controller = new AbortController()
    let start!: () => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    const transport = (async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Cancelled', 'AbortError')),
          { once: true },
        )
        start()
      })) as typeof fetch
    const pending = organizeResume(source, config, controller.signal, transport)
    await started
    controller.abort()
    await expect(pending).rejects.toThrow()
  })
  test('rejects missing configuration before transport', async () => {
    let calls = 0
    const transport = (async () => {
      calls++
      return response('{}')
    }) as typeof fetch
    await expect(
      organizeResume(source, { ...config, model: '' }, new AbortController().signal, transport),
    ).rejects.toThrow('缺少')
    expect(calls).toBe(0)
  })
})
