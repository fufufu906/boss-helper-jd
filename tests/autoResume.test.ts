import { expect, test } from 'bun:test'

import { defaultFormData } from '../src/composables/conf/info'
import { prepareAutoReview, resumeSettings } from '../src/composables/useApplying/autoMatch'
import { readAutoState, setAutoState, selectResume } from '../src/utils/autoResume'
import { importResumes, type LocalPresets, presetKey } from '../src/utils/resumePresets'

async function setup() {
  const data = new Map<string, unknown>()
  const db: LocalPresets = {
    async read<T>(key: `local:${string}`, fallback: T) {
      return structuredClone((data.get(key) as T) ?? fallback)
    },
    async write(key, value) {
      data.set(key, structuredClone(value))
    },
  }
  const files = [
    ['开发', '建设个人知识库，开发 FastAPI 接口'],
    ['测评', '执行模型评测，错误归因'],
    ['产品', '进行用户调研，编写 PRD，绘制产品原型'],
  ].map(([name, text]) => new File(['项目经历\n' + text], name + '.txt'))
  await importResumes(files, defaultFormData, db)
  const auto = await setAutoState(db, true)
  if (!auto.enabled || !auto.pool) throw Error('unavailable')
  return { db, pool: auto.pool }
}
test('自动选择保存到本机，绑定既有简历，新导入不改变选择，关闭恢复手动', async () => {
  const { db, pool } = await setup()
  await importResumes([new File(['其他经历'], '开发.txt')], defaultFormData, db)
  const restored = await readAutoState(db)
  expect(restored.enabled && restored.pool?.development.id).toEqual(pool.development.id)
  await setAutoState(db, false)
  expect((await readAutoState(db)).enabled).toBe(false)
})
test('已有绑定缺失时禁止回退为旧模板', async () => {
  const { db, pool } = await setup()
  await db.write(presetKey(pool.development.id), {})
  const state = await readAutoState(db)
  expect(state.enabled && state.error).toContain('AI 开发岗')
})
test('混合 JD 看主要职责，兼顾评估的开发岗和会 Python 的产品岗均正确路由', async () => {
  const { pool } = await setup()
  const tasks = [
    [
      'development',
      '算法应用工程实习生',
      '建设企业知识库、实现 RAG 检索与工具调用，支持大模型效果评估。',
    ],
    [
      'product',
      'AI 产品经理',
      '用户访谈，撰写 PRD，产品设计和需求分析。任职要求：了解 Python、RAG 和系统开发',
    ],
    ['evaluation', 'Agent 研发', '构建评测集和评分标准，分析 bad case，执行自动化评测。'],
    ['product', 'AI product manager', 'User research and product roadmap'],
    ['evaluation', 'LLM evaluation', 'Compare models and build benchmark datasets.'],
    ['development', 'FDE', '企业数字化，系统集成，开发内部自动化工具。'],
  ] as const
  for (const [expected, jobName, jobDescription] of tasks) {
    expect(selectResume(pool, { jobName, jobDescription }).candidate.id).toEqual(pool[expected].id)
  }
  expect(() => selectResume(pool, { jobName: 'Java后端', jobDescription: '' })).toThrow()
  expect(() => selectResume(pool, { jobDescription: '诚邀加入，欢迎投递' })).toThrow()
})
test('并行测试时每条 JD 的两次模型调用各自隔离', async () => {
  const { pool } = await setup()
  const requests: Record<string, string[]> = {}
  const model: any = {
    createAgent: () => true,
    chat: async (role: string, data: any, opt: any) => {
      const key = data.jobData.key
      ;(requests[key] ??= []).push(JSON.stringify(opt.prompt))
      await new Promise((resolve) => setTimeout(resolve, key === 'backend' ? 7 : 1))
      return {
        text:
          role === 'filtering'
            ? JSON.stringify({ score: 75, direction: '符合', reason: '模拟结果', excluded: false })
            : '草稿 ' + key,
      }
    },
  }
  const review = prepareAutoReview(
    model,
    pool,
    resumeSettings(),
    { filter: 'mock', greeting: 'mock' },
    false,
    true,
  )
  const results = await Promise.all(
    [
      ['backend', '后端开发'],
      ['product', '产品经理，用户调研，编写 PRD'],
      ['eval', '评测集和评分标准'],
    ].map(([key, jobDescription]) =>
      review({ jobData: { key, jobDescription } as any, rawData: null, state: {} }),
    ),
  )
  expect(results.map((r) => r.label)).toEqual(['AI 开发岗', 'AI 产品岗', 'AI 测评岗'])
  for (const [key, yes, no] of [
    ['backend', '个人知识库', '用户调研'],
    ['product', '用户调研', '错误归因'],
    ['eval', '错误归因', '个人知识库'],
  ] as const) {
    expect(requests[key]).toHaveLength(2)
    for (const input of requests[key]!) {
      expect(input).toContain(yes)
      expect(input).not.toContain(no)
    }
  }
})

test('仅预览显示被拦截的原稿和字数，正式流程不留原文、不发送', async () => {
  const { pool } = await setup()
  const raw = '做过知识库检索。' + '详细说明'.repeat(22)
  const chat: any = {
    createAgent: () => true,
    chat: async (role: string) => ({
      text:
        role === 'filtering'
          ? JSON.stringify({ score: 92, excluded: false, reason: '测试', direction: '开发' })
          : raw,
    }),
  }
  for (const preview of [true, false]) {
    const review = prepareAutoReview(chat, pool, resumeSettings(), {}, true, preview)
    const result = await review({
      jobData: { key: 'qa', jobDescription: '开发知识库检索接口' } as any,
      rawData: null,
      state: {},
    })
    expect(result.text).toBe('')
    expect(result.omitted).toBe(true)
    expect(result.message).toContain('超过 80 个字')
    expect(result.message.includes(raw)).toBe(preview)
    expect(result.message.includes('已拦截原稿（96 字）')).toBe(preview)
  }
})
