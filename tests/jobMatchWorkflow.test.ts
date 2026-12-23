import { expect, mock, test } from 'bun:test'

import { computed } from 'vue'

import { defaultRequirement } from '../src/utils/jobMatch'
import { buildResumePrompt } from '../src/utils/resumePrompt'

// No network, live Chrome, saved credentials or real HR data in these integration tests.
const calls: string[] = []
let rejectPublish = false
const log = { withContext: () => log, debug() {}, info() {}, error() {}, warn() {} }
Object.assign(globalThis, {
  computed,
  logger: log,
  jsonClone: (x: unknown) => JSON.parse(JSON.stringify(x)),
  alert: () => {},
  delay: async () => {},
})
mock.module('../src/message', () => ({ counter: {} }))
mock.module('../src/composables/usePipelineCache', () => ({ PipelineCacheManager: class {} }))
mock.module('../src/entrypoints/boss/requests', () => ({
  sameCompanyKey: 'company',
  sameHrKey: 'boss',
  sendPublishReq: async () => {
    calls.push('mock-apply')
    if (rejectPublish) throw new Error('平台未确认投递')
  },
  getBossData: async () => {
    calls.push('mock-boss')
    return {}
  },
}))
const { bossWorkflow } = await import('../src/entrypoints/boss/delivery')
const response = (score: number, excluded = false) =>
  JSON.stringify({ score, excluded, direction: '后端开发', reason: '负责订单接口开发' })
async function simulate(
  output: string,
  changes: {
    auto?: boolean
    missingPool?: boolean
    send?: boolean
    greetingText?: string
    revision?: string
    autoSupplementOnly?: boolean
    model?: boolean
    jd?: string
    resume?: boolean
    legacy?: boolean
    contact?: boolean
    timeout?: boolean
    rotation?: boolean
    seen?: boolean
    atLimit?: boolean
    rejectPublish?: boolean
    halted?: boolean
    sendFailed?: boolean
  } = {},
) {
  calls.length = 0
  rejectPublish = !!changes.rejectPublish
  const prompts: Record<string, string> = {}
  const jobData = { key: 'fake', jobName: '开发实习生', jobDescription: '' }
  const rawData = { jobitem: { contact: changes.contact === true } }
  const formData: any = new Proxy(
    {
      deliveryLimit: { value: 1 },
      aiFiltering: {
        enable: true,
        model: 'fake',
        score: 10,
        prompt: [{ role: 'user', content: 'old' }],
        match: {
          enabled: !changes.legacy,
          threshold: 40,
          useResume: true,
          requirement: defaultRequirement,
        },
      },
      aiGreeting: {
        enable: changes.send ?? true,
        model: 'fake',
        supplementOnly: !changes.auto,
        autoSupplementOnly: changes.autoSupplementOnly,
        prompt:
          changes.resume === false
            ? []
            : buildResumePrompt('实习中开发订单接口。', {
                target: '',
                days: '',
                duration: '',
                arrival: '',
              }),
      },
    },
    { get: (obj: any, key) => obj[key] ?? { value: false, enable: false } },
  )
  const candidate = (id: string, label: string) => {
    const text =
      id +
      '专属项目 ' +
      (id === 'dev' ? '写过订单接口' : id === 'pm' ? '做过用户访谈' : '做过模型评测')
    return {
      id,
      label,
      prompt: buildResumePrompt(text, { target: '', days: '', duration: '', arrival: '' }),
      text,
    }
  }
  const pool = {
    development: candidate('dev', 'AI 开发岗'),
    evaluation: candidate('eval', 'AI 测评岗'),
    product: candidate('pm', 'AI 产品岗'),
  }
  const route = { enabled: !!changes.auto, pool: changes.missingPool ? undefined : pool }
  if (changes.auto) formData.aiFiltering.enable = false
  const helper: any = {
    conf: { formData, routing: { value: route }, refreshRouting: async () => route },
    jobMaps: new Map(),
    jobResultMaps: new Map(),
    jobList: { value: [jobData] },
    currentJob: { value: '' },
    statistics: { todayData: { value: { total: 0, success: changes.atLimit ? 1 : 0, tasks: {} } } },
    chatModel: {
      createAgent: (agent: any, name: string) => {
        prompts[name] = JSON.stringify(agent.prompt)
        return changes.model !== false
      },
      chat: async (name: string, _data: any, opt: any) => {
        if (opt?.prompt) prompts[name] = JSON.stringify(opt.prompt)
        calls.push(name)
        if (changes.timeout) throw new Error('timeout')
        const draft = changes.jd?.includes('用户访谈')
          ? '做过用户访谈，梳理过具体需求。'
          : changes.jd?.includes('评测')
            ? '做过模型评测，逐条整理了错例。'
            : '写过订单接口，处理过订单状态变更。'
        if (
          name === 'greetings' &&
          calls.filter((x) => x === 'greetings').length === 2 &&
          changes.revision !== undefined
        )
          return { text: changes.revision }
        return { text: name === 'filtering' ? output : (changes.greetingText ?? draft) }
      },
    },
    onJobCardClick: async () => {
      calls.push('detail')
      jobData.jobDescription = changes.jd ?? '开发订单接口'
    },
    sendMessage: async (_: unknown, message: string) => {
      if (changes.sendFailed) throw Error('send failed')
      calls.push('mock-send:' + message)
    },
    loadMoreJob: async () => false,
    notification: async () => {},
  }
  const flow = await bossWorkflow(helper)
  const done = await flow.executeAll(
    new Map([['fake', rawData as any]]),
    changes.rotation
      ? {
          valid: () => !changes.halted,
          seen: new Set<string>(changes.seen ? ['fake'] : []),
          limit: 1,
          checkpoint: async () => {
            calls.push('checkpoint')
          },
        }
      : undefined,
  )
  return {
    count: helper.statistics.todayData.value.success,
    done,
    calls: [...calls],
    prompts,
    result: helper.jobResultMaps.get('fake'),
    error: flow.errorMessage.value,
  }
}
test('真实投递流程的模拟接口：先详情和评分，正好40分通过后才打招呼', async () => {
  const run = await simulate(response(40))
  expect(run.calls).toEqual([
    'detail',
    'filtering',
    'mock-apply',
    'mock-boss',
    'greetings',
    'mock-send:写过订单接口，处理过订单状态变更。',
  ])
  expect(run.result.msg).toContain('40分')
  expect(run.prompts.filtering).toContain('实习中开发订单接口')
  expect(run.prompts.greetings).toContain('补充段')
})
test('低分、明确排除、异常JSON与请求失败均不会调用模拟投递或发消息', async () => {
  for (const output of [response(39), response(98, true), '{}', response(98).slice(0, -1), '']) {
    const run = await simulate(output)
    expect(run.calls).toEqual(['detail', 'filtering'])
    expect(run.result.status).not.toBe('success')
  }
  expect((await simulate('', { timeout: true })).calls).toEqual(['detail', 'filtering'])
})
test('已沟通、空JD、无模型或缺失简历均不投递', async () => {
  expect((await simulate(response(98), { contact: true })).calls).toEqual([])
  expect((await simulate(response(98), { jd: ' ' })).calls).toEqual(['detail'])
  for (const changes of [{ model: false }, { resume: false }]) {
    const run = await simulate(response(98), changes)
    expect(run.calls).toEqual([])
    expect(run.error).toBeTruthy()
  }
})
test('切换回原版加减分规则仍有效', async () => {
  const run = await simulate('{"positive":[{"score":10,"reason":"双休"}],"negative":[]}', {
    legacy: true,
  })
  expect(run.calls).toContain('mock-apply')
  expect(run.prompts.filtering).toContain('old')
})

test('自动模式使用同一份简历，生成后才进入模拟投递，发送关闭仍可查看草稿', async () => {
  for (const [jd, role, other] of [
    ['以用户访谈和 PRD 为主，输出产品原型、产品需求文档、功能验收', 'pm', 'dev'],
    ['模型评测，搭建评测集和评分标准，分析 bad case', 'eval', 'pm'],
    ['后端开发，负责开发服务端接口', 'dev', 'eval'],
  ] as const) {
    const run = await simulate(response(65), { auto: true, send: false, jd })
    expect(run.calls).toEqual(['detail', 'filtering', 'greetings', 'mock-apply', 'mock-boss'])
    for (const name of ['filtering', 'greetings']) {
      expect(run.prompts[name]).toContain(role + '专属项目')
      expect(run.prompts[name]).not.toContain(other + '专属项目')
      expect(run.prompts[name]).not.toContain('实习中开发订单接口')
    }
    expect(run.result.reason).toContain('招呼语：')
  }
})
test('自动模式低分、排除或模型异常不再生成或投递', async () => {
  for (const raw of [response(39), response(100, true), '{}']) {
    expect((await simulate(raw, { auto: true })).calls).toEqual(['detail', 'filtering'])
  }
  expect((await simulate(response(70), { auto: true, greetingText: ' ' })).calls).toEqual([
    'detail',
    'filtering',
    'greetings',
  ])
  expect((await simulate(response(70), { auto: true, jd: ' ' })).calls).toEqual(['detail'])
  expect((await simulate(response(70), { auto: true, missingPool: true })).calls).toEqual([])
})
test('自动模式发送开关开启时只消费该岗位已生成的一份草稿', async () => {
  const run = await simulate(response(40), { auto: true, send: true })
  expect(run.calls).toEqual([
    'detail',
    'filtering',
    'greetings',
    'mock-apply',
    'mock-boss',
    'mock-send:写过订单接口，处理过订单状态变更。',
  ])
  expect(run.result.msg).toContain('AI 开发岗')
})

test('自动模式默认只发第二段，去掉问候，不影响手动模式原设置', async () => {
  const run = await simulate(response(75), { auto: true, greetingText: '您好！写过订单接口。' })
  expect(run.prompts.greetings).toContain('前 30 个字')
  expect(run.prompts.greetings).not.toContain('100—130')
  expect(run.calls.at(-1)).toBe('mock-send:写过订单接口。')
  expect(run.result.reason).toContain('招呼语：写过订单接口。')
  const full = await simulate(response(75), {
    auto: true,
    autoSupplementOnly: false,
    greetingText: '您好！写过订单接口。',
  })
  expect(full.calls.at(-1)).toBe('mock-send:您好！写过订单接口。')
})
test('空话和没有对应经历的补充段不会发送，平台原流程与评分保持不变', async () => {
  for (const greetingText of [
    '你好，我是某同学，做过订单接口。',
    '开发过图片分类服务。',
    '无匹配经历',
    '订单接口是我的求职方向。',
  ]) {
    const run = await simulate(response(70), { auto: true, greetingText })
    expect(run.calls).toEqual(['detail', 'filtering', 'greetings', 'mock-apply', 'mock-boss'])
    expect(run.result.reason).toContain('不发送补充段')
    expect(run.result.msg).toContain('70分')
  }
  expect(
    (await simulate(response(50), { greetingText: '您好，我是某同学。' })).calls.some((x) =>
      x.startsWith('mock-send:'),
    ),
  ).toBe(false)
})

test('自动与手动补充模式均只使用精简稿，模拟发送恰好一次，重写不重复评分或投递', async () => {
  const greetingText = '做过订单接口，' + '长描述'.repeat(32)
  const revision = '做过订单接口，支持按订单号查单。'
  for (const auto of [true, false]) {
    const run = await simulate(response(90), { auto, greetingText, revision })
    expect(run.calls.filter((x) => x === 'greetings')).toHaveLength(2)
    expect(run.calls.filter((x) => x === 'filtering')).toHaveLength(1)
    expect(run.calls.filter((x) => x === 'mock-apply')).toHaveLength(1)
    expect(run.calls.filter((x) => x.startsWith('mock-send:'))).toEqual(['mock-send:' + revision])
    if (auto) expect(run.result.reason).toContain('自动精简')
  }
  const failed = await simulate(response(90), {
    auto: true,
    greetingText,
    revision: '开发过订单接口，提速90%。',
  })
  expect(failed.calls.filter((x) => x.startsWith('mock-send:'))).toHaveLength(0)
  expect(failed.result.reason).toContain('数字和单位')
})

test('rotation checks duplicates, stops and the daily cap before any model or contact', async () => {
  for (const flags of [{ seen: true }, { atLimit: true }, { halted: true }]) {
    const run = await simulate(response(82), { auto: true, rotation: true, ...flags })
    expect(run.calls).toEqual([])
    expect(run.done).toBe('seen' in flags)
  }
})
test('rotation saves the contact exactly once, even when the optional second message fails', async () => {
  for (const sendFailed of [false, true]) {
    const run = await simulate(response(82), { auto: true, rotation: true, send: true, sendFailed })
    expect(run.calls.filter((x) => x === 'mock-apply')).toHaveLength(1)
    expect(run.calls.filter((x) => x === 'checkpoint')).toHaveLength(1)
    expect(run.count).toBe(1)
  }
})

test('an unconfirmed contact stops both modes and cannot send a follow-up', async () => {
  for (const rotation of [true, false]) {
    const run = await simulate(response(86), {
      auto: true,
      send: true,
      rotation,
      rejectPublish: true,
    })
    expect(run.count).toBe(0)
    expect(run.calls.filter((c) => c === 'mock-apply')).toHaveLength(1)
    expect(run.calls.some((c) => c.startsWith('mock-send:'))).toBe(false)
    expect(run.error).toContain('平台未确认投递')
  }
})
