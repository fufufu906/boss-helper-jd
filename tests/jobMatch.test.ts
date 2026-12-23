import { expect, test } from 'bun:test'

import { renderTemplate } from '../src/utils/ai'
import {
  confirmedResume,
  defaultThreshold,
  defaultRequirement,
  greetingPrompt,
  jobInputError,
  matchDecision,
  matchPrompt,
  matchSettingsError,
  matchSummary,
} from '../src/utils/jobMatch'
import { buildResumePrompt } from '../src/utils/resumePrompt'
import { finishSupplement, reviewSupplement } from '../src/utils/supplement'

const settings = {
  enabled: true,
  threshold: defaultThreshold,
  requirement: defaultRequirement,
  useResume: true,
}
const prompt = buildResumePrompt(
  '个人项目：做过订单系统接口。',
  { target: '测试方向', days: '', duration: '', arrival: '' },
  'compact',
)
const result = { score: 40, excluded: false, direction: '后端开发', reason: '有订单接口开发职责' }
const response = (changes: object = {}) => JSON.stringify({ ...result, ...changes })

test('使用本地六个方向，默认门槛为40，允许传统非AI岗位', () => {
  expect(defaultThreshold).toBe(40)
  for (const word of [
    'AI 应用开发',
    'Agent 开发',
    '后端开发',
    '全栈开发',
    'FDE',
    '产品与需求分析',
    'CRUD',
    '劳务',
  ])
    expect(defaultRequirement).toContain(word)
})
test('只读已确认消息的简历段，未选择简历时评分不带简历', () => {
  const resume = confirmedResume(prompt)
  expect(resume).toBe('个人项目：做过订单系统接口。')
  expect(confirmedResume([{ role: 'system', content: prompt[1]!.content }])).toBe('')
  expect(confirmedResume([{ role: 'user', content: '旧模板' }])).toBe('')
  expect(matchPrompt({ ...settings, useResume: false }, resume)[1]!.content).not.toContain(resume)
  expect(() => matchPrompt(settings, '')).toThrow(/确认/)
  expect(matchSettingsError({ ...settings, threshold: 101 }, resume)).toBeTruthy()
  expect(matchSettingsError({ ...settings, requirement: '  ' }, resume)).toBeTruthy()
})
test('评分输入含岗位与已确认简历，资料里的模板表达式不求值', () => {
  const content = matchPrompt(settings, confirmedResume(prompt) + '{{ rawData.secret }}')[1]!
    .content
  const rendered = renderTemplate(content, {
    jobData: { jobName: 'Java实习', brand: { name: '某公司' }, jobDescription: '开发商品模块' },
    rawData: { secret: '不应展示' },
  })
  for (const term of ['做过订单系统接口', 'Java实习', '开发商品模块', '某公司'])
    expect(rendered).toContain(term)
  for (const term of ['不应展示', '测试方向', '{{ jobData.']) expect(rendered).not.toContain(term)
})
test('边界值、明确排除及无匹配方向', () => {
  expect(matchDecision(response(), 40).pass).toBe(true)
  expect(matchDecision(response({ score: 39 }), 40).pass).toBe(false)
  expect(matchDecision(response({ score: 0 }), 0).pass).toBe(true)
  expect(matchDecision(response({ score: 100 }), 100).pass).toBe(true)
  expect(matchDecision(response({ score: 100, excluded: true }), 40).pass).toBe(false)
  expect(matchDecision(response({ direction: '无匹配' }), 0).pass).toBe(false)
  expect(matchDecision(response(), NaN).pass).toBe(false)
  expect(matchSummary(response())).toContain('40/100')
  expect(matchDecision('```json\n' + response() + '\n```', 40).pass).toBe(true)
})
test('空白、无效和不完整结果一律不放行', () => {
  for (const bad of [null, '40', 120, -1, 40.5, false])
    expect(matchDecision(response({ score: bad }), 0).valid).toBe(false)
  for (const bad of [
    '',
    '{}',
    '[]',
    'null',
    response().slice(0, -1),
    response({ excluded: 'false' }),
    response({ direction: '' }),
    response({ reason: null }),
    '{"positive":[]}',
  ])
    expect(matchDecision(bad, 0).pass).toBe(false)
  expect(jobInputError('  ')).toBeTruthy()
  expect(jobInputError(undefined)).toBeTruthy()
  expect(jobInputError('岗位职责')).toBe('')
})
test('补充模式保留简历和岗位信息，可切回原模板', () => {
  const before = JSON.stringify(prompt)
  const extra = greetingPrompt(prompt, true)
  expect(extra[0]!.content).toContain('不要重复问候')
  expect(extra[1]!.content).toContain('jobData.jobDescription')
  expect(confirmedResume(extra)).toEqual(confirmedResume(prompt))
  expect(JSON.stringify(greetingPrompt(prompt, false))).toBe(before)
})

test('新补充提示词完全替换旧开场要求，保留已选简历与 JD', () => {
  const prior = [{ role: 'system', content: '自我介绍旧指令' }, ...prompt] as typeof prompt
  const next = greetingPrompt(prior, true)
  expect(next).toHaveLength(2)
  expect(JSON.stringify(next)).not.toContain('旧指令')
  expect(JSON.stringify(next)).not.toContain('100—130')
  expect(next[0]!.content).toContain('前 30 个字')
  expect(next[1]!.content).toContain('做过订单系统接口')
  expect(next[1]!.content).toContain('{{ jobData.jobDescription }}')
  expect(greetingPrompt(prior, false)).toBe(prior)
})
test('第二段直接说实际做过的事，开发、产品、测评和近义词', () => {
  for (const [jd, resume, body] of [
    ['搭建知识库', '负责企业知识库', '做过知识库问答，给每条回答标出引用出处。'],
    ['撰写产品需求文档', '写过 PRD', '写过 PRD，把访谈里反复提到的问题拆成验收条件。'],
    ['跟踪 bad case', '分析过错例', '整理过错例，按回答出错的原因分类。'],
    ['模型评测', '负责大模型测评', '做过模型测评，按同一套标准比较输出。'],
    ['开发 agent', '搭建智能体', '搭过智能体，接入了工具调用。'],
    ['负责工作流开发', '搭建过自动化工作流', '做过工作流，把表单和审批串了起来。'],
    ['负责 API 开发', '接口开发', '在个人项目里写过订单接口。'],
  ] as const) {
    expect(reviewSupplement('你好！' + body, { jobDescription: jd }, resume).text).toBe(body)
  }
})
test('前30个字符要有动作、工作内容和简历依据，不通过则不发送', () => {
  const check = (text: string) =>
    reviewSupplement(text, { jobDescription: '订单接口开发' }, '开发过订单接口')
  for (const bad of [
    '您好！我是小陈，负责过订单接口。',
    '我有相关经验，做过订单接口。',
    '做过相关项目。',
    '订单接口是我感兴趣的方向。',
    '做过订单接口，期待您的回复。',
    '做过订单接口。' + '字'.repeat(75),
    '写过爬虫',
    '无匹配经历',
  ]) {
    expect(check(bad).text).toBe('')
  }
  expect(reviewSupplement('做过 RAG。', { jobDescription: 'local storage' }, 'RAG').text).toBe('')
  expect(check('做过' + '甲'.repeat(26) + '接口。').text).toBeTruthy()
  expect(check('做过' + '甲'.repeat(27) + '接口。').text).toBe('')
  expect(
    reviewSupplement('做过订单接口。', { jobDescription: '开发订单接口' }, '开发过智能体').text,
  ).toBe('')
})

const job = { jobDescription: '开发订单接口，参与 Agent 应用开发' }
const evidence = '实习中做过订单核查 Agent，单笔耗时从 10 分钟缩短到 3 分钟。独立开发订单接口。'
const longDraft =
  '做过订单核查 Agent，' + '使用多种工具，'.repeat(11) + '单笔耗时从10分钟缩短到3分钟。'
const shortDraft = '做过订单核查 Agent，单笔耗时从10分钟缩短到3分钟。'
const fixture = {
  raw: longDraft,
  job,
  resume: evidence,
  prompt: greetingPrompt(
    buildResumePrompt(evidence, { target: '', days: '', duration: '', arrival: '' }),
    true,
  ),
  stopped: () => false,
}
test('第二段优先写真实结果，超长稿仅精简一次，仍传同一简历和 JD', async () => {
  let calls = 0
  expect(fixture.prompt[0]!.content).toContain('具体成果')
  expect(fixture.prompt[0]!.content).toContain('不自行计算百分比')
  const result = await finishSupplement({
    ...fixture,
    raw: longDraft + '{{ rawData.secret }}',
    rewrite: async (p) => {
      calls++
      expect(confirmedResume(p)).toEqual(evidence)
      const rendered = p
        .map((m) => renderTemplate(m.content, { jobData: job, rawData: { secret: '不可展示' } }))
        .join('\n')
      expect(rendered).toContain(job.jobDescription)
      expect(rendered).not.toContain('不可展示')
      expect(rendered).toContain('超长草稿')
      return shortDraft
    },
  })
  expect(result.text).toBe(shortDraft)
  expect(result.note).toContain('自动精简')
  expect(result.reason).toBe('')
  expect(calls).toBe(1)
})
test('无指标时可写具体交付，80 字以内无需重写', async () => {
  let count = 0
  for (const raw of [
    shortDraft,
    '开发过订单接口，支持按订单号回查原始单据。',
    '做过订单接口' + '甲'.repeat(74),
  ]) {
    const r = await finishSupplement({
      ...fixture,
      raw,
      rewrite: async () => {
        count++
        return longDraft
      },
    })
    expect(r.text).toBe(raw)
  }
  expect(count).toBe(0)
})
test('精简后仍超长、编造数字、不相关、自我介绍、请求失败或停止，均不放行', async () => {
  for (const second of [
    longDraft,
    '开发过订单接口，节约了90%的时间。',
    '开发过订单接口，核查只要3秒。',
    '做过图像分割。',
    '我是某同学，做过订单接口。',
    '',
    null,
  ]) {
    let count = 0
    const out = await finishSupplement({
      ...fixture,
      rewrite: async () => {
        count++
        if (second === null) throw Error('offline')
        return second
      },
    })
    expect(count).toBe(1)
    expect(out.text).toBe('')
    expect(out.reason).toContain('不发送')
  }
  let stopped = false
  const out = await finishSupplement({
    ...fixture,
    stopped: () => stopped,
    rewrite: async () => {
      stopped = true
      return shortDraft
    },
  })
  expect(out.text).toBe('')
  expect(out.reason).toBe('已停止')
  expect(reviewSupplement(shortDraft, job, evidence.replace('3 分钟', '13 分钟')).text).toBe('')
})
