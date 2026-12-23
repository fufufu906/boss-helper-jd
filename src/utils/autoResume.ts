import type { FormData, Prompt } from '@/types/formData'

import { confirmedResume, jobInputError } from './jobMatch'
import { listPresets, presetKey, type LocalPresets } from './resumePresets'

export const routeStorageKey = 'local:boss-helper-jd-selection-v1'
export const labels = {
  development: 'AI 开发岗',
  evaluation: 'AI 测评岗',
  product: 'AI 产品岗',
} as const
type Role = keyof typeof labels
const roles = Object.keys(labels) as Role[]
type Binding = Record<Role, string>
export type Candidate = { id: string; label: string; prompt: Prompt; text: string }
export type ResumePool = Record<Role, Candidate>
export type AutoState = { enabled: false } | { enabled: true; pool?: ResumePool; error?: string }
export interface ResumeJob {
  jobName?: string
  jobDescription: string
  skills?: string[]
  jobLabels?: string[]
}

async function readPool(db: LocalPresets, ids: Binding): Promise<ResumePool> {
  const pool = {} as ResumePool
  const index = await listPresets(db)
  const used = new Set<string>()
  for (const role of roles) {
    const id = ids[role]
    if (!id || !index.some((item) => item.value === id && item.label === labels[role]))
      throw new Error('缺少' + labels[role] + '简历，请在多份简历中检查。')
    const saved = await db.read<FormData | null>(presetKey(id), null)
    const prompt = saved?.aiGreeting?.prompt
    const text = prompt && confirmedResume(prompt)
    if (!prompt || !text || !prompt.some((p) => p.content.includes('jobData.jobDescription')))
      throw new Error(labels[role] + '缺少可用的简历或 JD 模板，请重新确认该版本。')
    if (used.has(text)) throw new Error('检测到两份内容相同的简历，请核对预设。')
    used.add(text)
    pool[role] = { id, label: labels[role], prompt, text }
  }
  return pool
}

export async function readAutoState(db: LocalPresets): Promise<AutoState> {
  try {
    const ids = await db.read<Binding | null>(routeStorageKey, null)
    return ids ? { enabled: true, pool: await readPool(db, ids) } : { enabled: false }
  } catch (e) {
    return { enabled: true, error: e instanceof Error ? e.message : '简历配置读取失败' }
  }
}

export async function setAutoState(db: LocalPresets, enabled: boolean): Promise<AutoState> {
  if (!enabled) {
    await db.write(routeStorageKey, false)
    return { enabled: false }
  }
  const index = await listPresets(db)
  const ids = {} as Binding
  for (const role of roles) {
    const found = index.filter((p) => p.label === labels[role] && p.value.startsWith('resume-'))
    if (found.length !== 1) throw new Error('需要一份名为「' + labels[role] + '」的独立简历。')
    ids[role] = found[0]!.value
  }
  const pool = await readPool(db, ids)
  await db.write(routeStorageKey, ids)
  return { enabled: true, pool }
}

// A feature counts at most once. Responsibilities have more weight than tool lists.
// Shared technology (Python, RAG, Agent) alone must not trump the purpose of the role.
type Feature = [RegExp, number, string]
const rules: Record<Role, Feature[]> = {
  product: [
    [
      /产品经理|产品助理|产品策划|产品实习|产品岗|产品运营实习|product\s*(?:manager|owner)|\bapm\b/i,
      10,
      '产品岗位',
    ],
    [
      /需求调研|用户调研|用户访谈|调研用户|挖掘.{0,5}需求|用户研究|需求分析|需求梳理|业务调研|需求收集|用户痛点|用户画像|user research/i,
      6,
      '用户与需求调研',
    ],
    [/需求文档|需求规格|\bprd\b|产品文档|产品方案|用户故事|user stor(?:y|ies)/i, 8, '产品需求文档'],
    [
      /产品设计|交互设计|原型|产品规划|产品路线|产品策略|产品迭代|功能规划|axure|figma|roadmap|prototyp/i,
      7,
      '产品设计与迭代',
    ],
    [
      /推动.{0,10}(落地|上线|交付)|协调.{0,8}(研发|设计)|版本规划|功能验收|产品验收|项目推进|业务流程梳理|流程优化|跨部门|业务分析师/i,
      4,
      '产品落地与验收',
    ],
    [
      /留存率|转化率|用户增长|用户反馈|体验优化|竞品分析|埋点|产品指标|用户体验|增长策略|a\/b\s*测试/i,
      4,
      '产品体验与指标',
    ],
  ],
  evaluation: [
    [
      /(?:模型|智能体|agent|llm|算法|ai|多模态|效果|数据|对话|应用|生成式|系统)[^，。；,;]{0,5}(?:测评|评测|效果评估|质量评估)|评测工程师|测评工程师|评测实习|评估体系|evaluation|\bevals?\b/i,
      9,
      '模型或智能体评测',
    ],
    [
      /评测集|测评集|测试集|评估集|基准集|benchmark|黄金集|评测数据|评测样本|评估数据集|测试样本|评测题|题库构建/i,
      7,
      '评测集与基准',
    ],
    [
      /评测标准|评估标准|评分标准|评估指标|评价指标|指标体系|评测指标|评分维度|评测体系|打分规则|rubric|as.a.judge|裁判模型|人工打分|人评|机评/i,
      7,
      '评价标准与打分',
    ],
    [
      /bad\s*case|错误归因|错例分析|问题归因|失败案例|误差分析|效果分析|误判分析|错误分析|幻觉率|幻觉检测|一致性校验/i,
      6,
      '错误分析与归因',
    ],
    [
      /自动化评测|自动化测评|评测脚本|评测框架|对比实验|模型对比|回归评测|效果回归|离线评估|红队评测|对抗测试|准确率|召回率|评测平台/i,
      5,
      '评测流程与验证',
    ],
    [
      /评测|测评|模型评估|评估模型|评估.{0,6}(输出质量|回答质量|生成质量)|效果评估|模型效果|评估大模型|质量评价|偏好对齐/i,
      3,
      '效果评估',
    ],
  ],
  development: [
    [
      /后端|服务端|全栈|软件工程|软件开发|开发工程师|研发工程师|开发实习|研发实习|工程开发|全端|程序员|\bfde\b|前线部署|forward deployed|backend|back.end|full.stack|software engineer/i,
      9,
      '软件开发与工程交付',
    ],
    [
      /(?:开发|搭建|构建|实现|设计|研发|建设)[^，。；,;]{0,14}(?:服务|系统|应用|平台|智能体|agent|接口|插件|工具|模块|工作流|知识库|检索)|(?:智能体|agent|软件|应用|系统|业务|平台|工具|接口|功能|模块|程序|框架|全链路).{0,3}(?:研发|开发|编码|工程化)/i,
      6,
      '应用与系统开发',
    ],
    [
      /微服务|接口设计|接口联调|api\s*(开发|设计|服务)|restful|数据库|并发|分布式|代码实现|代码编写|编写代码|业务逻辑|性能调优|服务架构|前后端|工程化落地/i,
      6,
      '接口和服务实现',
    ],
    [
      /fastapi|django|spring\s*boot|golang|vue\s*3?|react\b|node\.?js|typescript|postgres|mysql|redis|docker|kubernetes|k8s/i,
      4,
      '开发框架与基础设施',
    ],
    [
      /rag\b|langchain|langgraph|mcp\b|tool.call|function.call|工具调用|向量检索|知识库|工作流编排|系统集成|模型接入|企业数字化|应用实施|agentic|数据管道|服务部署/i,
      3,
      'AI 应用与集成',
    ],
    [
      /python|java\b|\bgo\b|c\+\+|编程|代码|智能体|\bagents?\b|大模型应用|ai\s*应用|自动化工具|技术实施|解决方案工程师/i,
      2,
      '编程与智能体技术',
    ],
  ],
}

// Reward distinctive four-character phrases and technical tokens found in one version only.
const tokens = (raw: string) => {
  const result = new Set<string>()
  for (const match of raw.toLowerCase().matchAll(/[a-z][a-z0-9.+#-]{2,}|[\u4e00-\u9fff]{4,}/g)) {
    const word = match[0]
    if (/^[a-z]/.test(word)) result.add(word)
    else for (let i = 0; i <= word.length - 4; i++) result.add(word.slice(i, i + 4))
  }
  return result
}
const normalized = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export class ResumeSelectionError extends Error {}
export function selectResume(pool: ResumePool, job: ResumeJob) {
  const desc = normalized(job.jobDescription || '')
  if (jobInputError(desc)) throw new ResumeSelectionError('没有有效的岗位描述，已跳过。')
  const title = normalized(job.jobName || '')
  const [body = '', ...qualifications] = desc.split(
    /(?:任职要求|岗位要求|任职资格|加分项|优先条件|任职条件|qualifications|requirements)\s*[:：]?/i,
  )
  const duties = (body.trim() || desc).replace(
    /(?:配合|协助|对接|协同|与|和|跟)(?:业务|研发|公司|其他)?(?:产品经理|产品团队|开发工程师|后端团队|评测团队|研发团队)(?!岗位)/g,
    '',
  )
  const main = duties
    .split(/[。；;，,]/)
    .filter(
      (part) =>
        !/^\s*(?:同时)?(?:支持|协助|配合|兼顾|辅助|偶尔|了解|熟悉|优先|加分|有机会参与)/.test(part),
    )
    .join('。')
  const extra = [...qualifications, ...(job.skills || []), ...(job.jobLabels || [])].join(' ')
  const query = tokens(title + ' ' + duties)
  const vocab = roles.map((role) => tokens(pool[role].text))
  const ranked = roles
    .map((role, i) => {
      const candidate = pool[role]
      let score = 0,
        titleWeight = 0
      const hits: { name: string; value: number }[] = []
      for (const [pattern, weight, name] of rules[role]) {
        const inTitle = pattern.test(title)
        const inBody = pattern.test(duties)
        if (!inTitle && !inBody && !pattern.test(extra)) continue
        const bodyWeight = inBody ? (!main.trim() || pattern.test(main) ? 1.3 : 0.43) : 0
        const points =
          weight *
          ((inTitle ? 1 : 0) + bodyWeight || 0.28) *
          (pattern.test(candidate.text) ? 1.12 : 1)
        if (inTitle) titleWeight += weight
        score += points
        hits.push({ name, value: points })
      }
      let distinct = 0
      for (const token of query) {
        if (vocab[i]!.has(token) && !vocab.some((v, j) => j !== i && v.has(token))) distinct++
      }
      const overlap = Math.min(5, distinct * 0.55)
      const reasons = hits
        .sort((a, b) => b.value - a.value)
        .slice(0, 3)
        .map((x) => x.name)
      if (distinct >= 2) reasons.push('有相应的简历经历')
      return { candidate, score: score + overlap, titleWeight, reasons }
    })
    .sort((a, b) => b.score - a.score || b.titleWeight - a.titleWeight)
  const best = ranked[0]!
  if (!best.reasons.length || best.score < 1)
    throw new ResumeSelectionError('岗位方向不明确，三份简历均缺少匹配线索，已跳过。')
  return {
    candidate: best.candidate,
    reason: best.reasons.join('、'),
    summary: best.candidate.label + ' · ' + best.reasons.join('、'),
  }
}
