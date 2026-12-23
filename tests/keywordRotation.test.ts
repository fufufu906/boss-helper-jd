import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  advance,
  at,
  canContinue,
  initialPlan,
  onTarget,
  parseWords,
  previewPair,
  samePlan,
  searchUrl,
  total,
  validatePlan,
  waitSeconds,
  type Ticket,
} from '../src/utils/keywordRotation'
const source =
  'https://www.zhipin.com/web/geek/jobs?city=100010000&query=agent&jobType=1902&experience=108,102&degree=203&scale=303,304,305,306&page=4&district=ab'
test('resume the remaining cities for FDE, then Python, visiting each combination once', () => {
  const startingPlan = { ...initialPlan(), index: 26 }
  let p = startingPlan
  assert.deepEqual(at(p), { word: 'FDE', city: '深圳' })
  assert.deepEqual(at(p, 4), { word: 'Python', city: '杭州' })
  assert.equal(waitSeconds(p), 6)
  assert.equal(waitSeconds(advance(advance(advance(p)))), 360)
  const results = new Set<string>()
  for (let i = 0; i < total(p); i++) {
    validatePlan(p)
    results.add(JSON.stringify(at(p)))
    p = advance(p)
  }
  assert.equal(results.size, 100)
  assert.equal(p.completed, 100)
  assert.deepEqual(at(p), at(startingPlan))
})
test('preview never changes the live cursor', () => {
  const p = initialPlan()
  assert.deepEqual(previewPair(p, 0), at(p))
  assert.deepEqual(previewPair(p, 1), { word: '后端开发', city: '杭州' })
  assert.deepEqual(p, initialPlan())
})
test('settings normalize words and reject an unusable plan', () => {
  assert.deepEqual(parseWords('Agent、AGENT，，产品助理;AI engineer\nPython'), [
    'Agent',
    '产品助理',
    'AI engineer',
    'Python',
  ])
  for (const changes of [{ words: [] }, { cities: [] }, { index: 100 }, { gap: -1 }])
    assert.throws(() => validatePlan({ ...initialPlan(), ...changes }))
})
test('search keeps job filters, drops stale city metadata and pagination', () => {
  const url = searchUrl(source, at(initialPlan()))
  assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
    city: '101210100',
    query: '全栈开发',
    jobType: '1902',
    experience: '108,102',
    degree: '203',
    scale: '303,304,305,306',
  })
  assert.equal(onTarget(url.replaceAll('%2C', ','), url), true)
  assert.throws(() => searchUrl('https://example.com/web/geek/jobs', at(initialPlan())))
})
test('a fresh ticket can only resume in a matching search with unchanged settings', () => {
  const plan = initialPlan()
  const t: Ticket = {
    token: 'once',
    expires: 300,
    run: {
      mode: 'apply',
      day: 'day',
      profile: 'default',
      plan,
      demoStep: 0,
      summary: [],
      limit: 120,
      threshold: 40,
      filters: source,
    },
  }
  const ctx = {
    url: searchUrl(source, at(plan)),
    source,
    day: 'day',
    profile: 'default',
    nav: 'navigate',
    now: 220,
  }
  assert.equal(canContinue(t, 'once', ctx), true)
  assert.equal(canContinue(null, 'once', ctx), false)
  assert.equal(canContinue(t, 'bad', ctx), false)
  for (const changes of [
    { url: source },
    { url: ctx.url.replace('1902', '1901') },
    { nav: 'reload' },
    { nav: 'back_forward' },
    { day: 'new' },
    { profile: 'other' },
    { now: 301 },
    { source: '' },
    { source: 'https://www.zhipin.com/web/user/login' },
  ])
    assert.equal(canContinue(t, 'once', { ...ctx, ...changes }), false)
})

test('Chrome storage can reorder fields without changing the itinerary', () => {
  const p = initialPlan()
  const roundTrip = {
    completed: p.completed,
    index: p.index,
    gap: p.gap,
    cities: [...p.cities],
    words: [...p.words],
  }
  assert.ok(samePlan(roundTrip, p))
  assert.ok(!samePlan(advance(roundTrip), p))
  assert.ok(!samePlan({ ...roundTrip, words: [...p.words].reverse() }, p))
  assert.ok(!samePlan({ ...roundTrip, cities: [...p.cities].reverse() }, p))
  assert.ok(!samePlan({ ...roundTrip, gap: 1 }, p))
})
