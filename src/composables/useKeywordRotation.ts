import { computed, onBeforeUnmount, ref } from 'vue'

import { counter } from '@/message'
import { getCurDay } from '@/utils'
import {
  activePair,
  advance,
  at,
  canContinue,
  initialPlan,
  isSearch,
  onTarget,
  pairLabel,
  samePlan,
  searchUrl,
  targetOf,
  total,
  validatePlan,
  waitSeconds,
  type RotationPlan,
  type Ticket,
  type Run,
} from '@/utils/keywordRotation'

import type { useHelper } from './useHelper'
import { todayKey } from './useStatistics'

const transferKey = 'boss-helper-search-next-v1'
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
type Saved = { plan: RotationPlan; day: string; seen: string[]; last: string }
export function useKeywordRotation(helper: ReturnType<typeof useHelper>) {
  const plan = ref(initialPlan())
  const ready = ref(false),
    busy = ref(false),
    info = ref(''),
    error = ref('')
  const mode = ref<Run['mode']>('search')
  const enabled = computed(() => isSearch(location.href))
  const user = () => window._PAGE?.encryptUserId || ''
  const profile = () => helper.conf.formDataPreset.value
  const today = helper.statistics.todayData
  const maximum = () => Number(helper.conf.formData.deliveryLimit.value)
  const account = user()
  const key = 'local:rotation-v1-' + account
  const nextKey = key + '-next'
  const seen = new Set<string>()
  let stopped = false,
    leaving = false,
    last = ''
  const halt = () => {
    stopped = true
    if (helper.workflow?.status.value === 'running') helper.stop()
  }
  const cancel = () => {
    if (!busy.value) return
    halt()
    info.value = '轮询已暂停，保留进度'
  }
  function departed() {
    if (busy.value) halt()
  }
  window.addEventListener('pagehide', departed)
  onBeforeUnmount(() => {
    departed()
    window.removeEventListener('pagehide', departed)
  })
  async function save(p: RotationPlan = plan.value) {
    validatePlan(p)
    if (!account || account !== user()) throw Error('登录状态变化，请确认账户。')
    const data: Saved = { plan: clone(p), day: today.value.date, seen: Array.from(seen), last }
    await counter.storageSet(key, data)
    plan.value = data.plan
  }
  async function edit(p: RotationPlan) {
    if (busy.value) return false
    try {
      last = ''
      await save(p)
      info.value = '已保存，下次从 ' + pairLabel(at(p)) + ' 开始'
      error.value = ''
      return true
    } catch (e) {
      error.value = (e as Error).message
      return false
    }
  }
  function sessionOK(run: Run) {
    return (
      !stopped &&
      !!account &&
      account === user() &&
      run.profile === profile() &&
      run.day === getCurDay() &&
      isSearch(location.href) &&
      !document.querySelector(
        'iframe[src*="/captcha/"],.verify-dialog,.login-dialog,.geetest_panel_show,.verify-wrap,.security-check-dialog',
      )
    )
  }
  function rulesOK(run: Run) {
    const route = helper.conf.routing.value
    return (
      run.mode === 'search' ||
      (route.enabled &&
        !!route.pool &&
        maximum() === run.limit &&
        (helper.conf.formData.aiFiltering.match?.threshold ?? 40) === run.threshold)
    )
  }
  async function wait(run: Run, secs: number, label: string) {
    const end = Date.now() + 1000 * secs
    const src = location.href
    while (Date.now() < end) {
      if (stopped) return
      if (!sessionOK(run) || location.href !== src || !rulesOK(run))
        throw Error('页面、登录状态或配置变化，已暂停。')
      info.value = label + ' · ' + Math.ceil((end - Date.now()) / 1000) + ' 秒'
      await pause(Math.min(450, end - Date.now()))
    }
  }
  async function transfer(run: Run) {
    if (stopped) return
    if (!sessionOK(run) || !rulesOK(run)) throw Error('登录或筛选状态变化，已暂停。')
    if (run.mode === 'apply' && today.value.success >= run.limit)
      throw Error('已达到今日投递上限。')
    const ticket: Ticket = {
      token: crypto.randomUUID(),
      expires: Date.now() + 60000,
      run: clone(run),
    }
    await counter.storageSet(nextKey, ticket)
    if (stopped || !sessionOK(run)) return
    // Only an intentional navigation from this very tab may consume this ticket.
    sessionStorage.setItem(transferKey, ticket.token)
    info.value = '切换至 ' + pairLabel(activePair(run))
    leaving = true
    window.location.replace(targetOf(run))
    await pause(15000)
    leaving = false
    sessionStorage.removeItem(transferKey)
    if (!stopped) throw Error('搜索页面未切换，已暂停。')
  }
  async function processPage(run: Run) {
    const pair = activePair(run)
    const label = pairLabel(pair)
    const target = targetOf(run)
    const valid = () => sessionOK(run) && rulesOK(run) && onTarget(location.href, target)
    const guard = () => {
      if (!valid()) throw Error('登录、验证、搜索条件或评分设置变化，已暂停。')
    }
    info.value = '正在读取 ' + label
    const until = Date.now() + 20000
    let empty = false
    while (!helper.jobList.value.length) {
      guard()
      const area = document.querySelector('.page-jobs-main,.page-job-wrapper')
      if (
        area &&
        /暂无符合|没有找到相关|没有符合|暂无相关职位|未找到相关职位|暂时没有相关职位/.test(
          area.textContent || '',
        )
      ) {
        empty = true
        break
      }
      if (Date.now() > until)
        throw Error('职位列表未加载，已暂停并保留当前词。请检查页面后再继续。')
      await pause(400)
    }
    guard()
    const list = helper.jobList.value
    if (pair.city !== '全国' && list.length && !list.some((j) => j.address?.startsWith(pair.city)))
      throw Error('返回城市与目标不一致，已暂停。')
    const count = list.length
    if (run.mode === 'search') {
      run.summary.push(label + ' ' + count + ' 个岗位')
      info.value = '只搜不投 · ' + run.summary.join(' → ')
      if (run.demoStep > 0 || total(run.plan) === 1) {
        info.value += ' · 试搜完成，投递进度未变'
        return
      }
      run.demoStep++
      await wait(run, 6, info.value + '，下一组 ' + pairLabel(activePair(run)))
      guard()
      return transfer(run)
    }
    if (today.value.success >= run.limit) throw Error('已达到今日投递上限。')
    const before = today.value.success
    const checkpoint = async (published: boolean) => {
      if (published) await counter.storageSet(todayKey, clone(today.value))
      await save()
    }
    if (!empty && list.some((j) => !seen.has(j.key))) {
      info.value = '轮询投递中 · ' + label + ' · 本页 ' + count + ' 个岗位'
      if (!helper.runSearchPage) throw Error('当前页面不支持轮询。')
      const complete = await helper.runSearchPage({ seen, valid, limit: run.limit, checkpoint })
      await checkpoint(true)
      if (stopped) return
      if (!complete)
        throw Error(
          today.value.success >= run.limit
            ? '已达到今日投递上限。'
            : helper.workflow?.errorMessage.value || '任务中断，保留当前组。',
        )
    }
    guard()
    last = label + ' · ' + count + ' 个岗位，投递 ' + (today.value.success - before) + ' 个'
    const gap = waitSeconds(run.plan)
    run.plan = advance(run.plan)
    await save(run.plan)
    if (run.plan.completed >= total(run.plan)) {
      info.value = '本轮已完成 · ' + last
      return
    }
    if (today.value.success >= run.limit) throw Error('已达到今日投递上限。')
    await wait(run, gap, last + '，下一组 ' + pairLabel(activePair(run)))
    guard()
    await transfer(run)
  }
  async function start(kind: Run['mode'], token?: string) {
    if (busy.value || helper.workflow?.status.value === 'running') return
    stopped = false
    busy.value = true
    mode.value = kind
    error.value = ''
    try {
      if (!account || account !== user()) throw Error('请先登录 BOSS 直聘。')
      if (!enabled.value) throw Error('请在 BOSS 职位搜索列表中使用。')
      await navigator.locks.request(
        'boss-helper-keyword-rotation',
        { ifAvailable: true },
        async (lock) => {
          if (!lock) throw Error('已有其他页面正在轮询。')
          if (stopped) return
          if (token) {
            const ticket = await counter.storageGet<Ticket | null>(nextKey, null)
            if (!ticket || ticket.token !== token) throw Error('轮询凭据已失效，需手动继续。')
            await counter.storageRm(nextKey)
            const nav = performance.getEntriesByType('navigation')[0] as
              | PerformanceNavigationTiming
              | undefined
            if (
              !canContinue(ticket, token, {
                day: getCurDay(),
                profile: profile(),
                url: location.href,
                now: Date.now(),
                nav: nav?.type || '',
                source: document.referrer,
              })
            )
              throw Error('已暂停。页面不是预期的下一组搜索，请手动继续。')
            const run = ticket.run
            validatePlan(run.plan)
            if (!samePlan(run.plan, plan.value)) throw Error('轮询计划已修改，请手动继续。')
            mode.value = run.mode
            return processPage(run)
          }
          const p = clone(plan.value)
          validatePlan(p)
          if (kind === 'apply') {
            if (p.completed === total(p)) p.completed = 0
            await helper.statistics.updateStatistics()
            if (!Number.isInteger(maximum()) || maximum() < 1 || today.value.success >= maximum())
              throw Error('已达到今日投递上限或上限无效。')
            const route = await helper.conf.refreshRouting()
            if (!route.enabled || !route.pool)
              throw Error('请在 AI 页确认启用三份简历自动选择和评分。')
            await save(p)
          }
          const run: Run = {
            mode: kind,
            profile: profile(),
            day: getCurDay(),
            plan: p,
            demoStep: 0,
            summary: [],
            limit: maximum(),
            threshold: helper.conf.formData.aiFiltering.match?.threshold ?? 40,
            filters: searchUrl(location.href, at(p)),
          }
          if (onTarget(location.href, targetOf(run))) return processPage(run)
          await transfer(run)
        },
      )
    } catch (e) {
      if (!stopped) {
        error.value = (e as Error).message || '轮询异常，已暂停。'
        info.value = ''
      }
    } finally {
      if (!leaving) busy.value = false
    }
  }
  async function init() {
    if (!enabled.value) return
    try {
      const token = sessionStorage.getItem(transferKey)
      sessionStorage.removeItem(transferKey)
      if (!account) {
        error.value = '登录 BOSS 后可使用轮询。'
        return
      }
      const stored = await counter.storageGet<Saved | null>(key, null)
      if (stored) {
        validatePlan(stored.plan)
        plan.value = stored.plan
        last = stored.last
        if (stored.day === getCurDay()) stored.seen.forEach((k) => seen.add(k))
        if (last) info.value = '上次完成 · ' + last
      }
      ready.value = true
      if (token) await start('search', token)
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  return { ready, enabled, plan, busy, mode, info, error, init, start, cancel, edit }
}
