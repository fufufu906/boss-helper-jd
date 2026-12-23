// Example itinerary. Keep user changes and progress in extension storage.
export const originalKeywords = [
  '全栈开发',
  '后端开发',
  'AI应用开发',
  'Agent',
  '产品经理',
  'FDE',
  'Python',
  '智能体',
  '数字化',
  'AI产品',
  'Java开发',
  'RAG',
  '软件开发',
  '产品助理',
  '大模型应用',
  '解决方案',
  '需求分析',
  '服务端开发',
  '流程自动化',
  '产品实习生',
]
export const locations = {
  杭州: '101210100',
  深圳: '101280600',
  上海: '101020100',
  广州: '101280100',
  全国: '100010000',
}
export type City = keyof typeof locations
export const allCities = Object.keys(locations) as City[]
export type Pair = { word: string; city: City }
export type RotationPlan = {
  words: string[]
  cities: City[]
  gap: number
  index: number
  completed: number
}
export function initialPlan(): RotationPlan {
  return {
    words: [...originalKeywords],
    cities: [...allCities],
    gap: 6,
    index: 0,
    completed: 0,
  }
}
export function parseWords(raw: string) {
  const seen = new Set<string>()
  const words: string[] = []
  for (const chunk of raw.split(/[\r\n,，、;；]+/)) {
    const word = chunk.trim()
    if (!word || seen.has(word.toLowerCase())) continue
    if (word.length > 60) throw new Error('单个关键词最多 60 个字符，请用换行或逗号分隔。')
    seen.add(word.toLowerCase())
    words.push(word)
  }
  return words
}
export function total(plan: RotationPlan) {
  return plan.words.length * plan.cities.length
}
export function validatePlan(plan: RotationPlan) {
  if (!plan.words.length || plan.words.some((w) => !w.trim()) || plan.words.length > 100)
    throw new Error('请输入 1 到 100 个搜索关键词。')
  if (!plan.cities.length || plan.cities.some((c) => !allCities.includes(c)))
    throw new Error('请至少选择一个目标城市。')
  if (!Number.isFinite(plan.gap) || plan.gap < 0 || plan.gap > 1440)
    throw new Error('换词间隔应为 0 到 1440 分钟。')
  if (
    !Number.isInteger(plan.index) ||
    plan.index < 0 ||
    plan.index >= total(plan) ||
    !Number.isInteger(plan.completed) ||
    plan.completed < 0 ||
    plan.completed > total(plan)
  )
    throw new Error('搜索进度异常，请重新选择起点。')
}
// Extension storage may reorder object properties, while array order is meaningful.
export function samePlan(a: RotationPlan, b: RotationPlan) {
  return (
    a.index === b.index &&
    a.completed === b.completed &&
    a.gap === b.gap &&
    a.cities.length === b.cities.length &&
    a.cities.every((c, i) => c === b.cities[i]) &&
    a.words.length === b.words.length &&
    a.words.every((w, i) => w === b.words[i])
  )
}
export function at(plan: RotationPlan, offset = 0): Pair {
  const i = (plan.index + offset) % total(plan)
  return {
    word: plan.words[Math.floor(i / plan.cities.length)]!,
    city: plan.cities[i % plan.cities.length]!,
  }
}
export function previewPair(plan: RotationPlan, step: number) {
  // One city and two keywords let the user test the actual search without applying.
  return at(plan, step * (plan.words.length > 1 ? plan.cities.length : 1))
}
export function advance(plan: RotationPlan): RotationPlan {
  return {
    ...plan,
    index: (plan.index + 1) % total(plan),
    completed: Math.min(plan.completed + 1, total(plan)),
  }
}
export function pairLabel(pair: Pair) {
  return pair.word + ' · ' + pair.city
}
export function waitSeconds(p: RotationPlan) {
  return at(p).word === at(p, 1).word ? 6 : Math.max(6, Math.round(p.gap * 60))
}
export function isSearch(url: string) {
  const u = new URL(url)
  return u.origin === 'https://www.zhipin.com' && u.pathname === '/web/geek/jobs'
}
// Keep the job filters intact. Never take pagination, district, tracking or login state along.
const filters = [
  'jobType',
  'experience',
  'degree',
  'salary',
  'scale',
  'industry',
  'stage',
  'financeStage',
  'position',
  'positionType',
  'jobLabels',
  'business',
  'period',
  'subwayType',
  'partTimeType',
  'workDays',
  'jobTime',
  'salaryType',
  'payType',
  'sortType',
  'exchange',
  'days',
  'graduateYear',
  'bossActive',
  'jobSource',
  'jobStatus',
]
export function searchUrl(source: string, pair: Pair) {
  if (!isSearch(source)) throw new Error('请从 BOSS 职位搜索列表开始轮询。')
  const prev = new URL(source)
  const u = new URL(prev.pathname, prev.origin)
  u.searchParams.set('city', locations[pair.city])
  for (const k of filters) for (const v of prev.searchParams.getAll(k)) u.searchParams.append(k, v)
  u.searchParams.set('query', pair.word)
  return u.href
}
export function onTarget(url: string, target: string) {
  if (!isSearch(url) || !isSearch(target)) return false
  const a = new URL(url),
    b = new URL(target)
  return ['city', 'query', ...filters].every(
    (k) => JSON.stringify(a.searchParams.getAll(k)) === JSON.stringify(b.searchParams.getAll(k)),
  )
}
export interface Run {
  mode: 'search' | 'apply'
  day: string
  profile: string
  plan: RotationPlan
  demoStep: number
  summary: string[]
  limit: number
  threshold: number
  filters: string
}
export function activePair(run: Run) {
  return run.mode === 'search' ? previewPair(run.plan, run.demoStep) : at(run.plan)
}
export function targetOf(run: Run) {
  return searchUrl(run.filters, activePair(run))
}
export type Ticket = { token: string; expires: number; run: Run }
export function canContinue(
  ticket: Ticket | null,
  token: string | null,
  ctx: {
    url: string
    day: string
    profile: string
    nav: string
    source: string
    now: number
  },
) {
  if (
    !ticket ||
    !token ||
    ticket.token !== token ||
    ticket.expires < ctx.now ||
    ctx.nav !== 'navigate' ||
    ctx.profile !== ticket.run.profile ||
    ctx.day !== ticket.run.day ||
    !ctx.source ||
    !isSearch(ctx.source) ||
    !onTarget(ctx.url, targetOf(ticket.run))
  )
    return false
  return ticket.run.mode === 'search' || ticket.run.mode === 'apply'
}
