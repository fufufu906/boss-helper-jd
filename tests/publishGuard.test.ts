import { expect, test } from 'bun:test'

Object.assign(globalThis, {
  useToast: () => ({ add() {} }),
  window: { Cookie: { get: () => 'test' } },
})
const { sendPublishReq } = await import('../src/entrypoints/boss/requests')
const data = { securityId: 'test', encryptJobId: 'test' }
test('limit, frequency, network and ambiguous response never trigger a second POST', async () => {
  const original = globalThis.fetch
  try {
    for (const reply of [
      {
        code: 1,
        zpData: { bizData: { chatRemindDialog: { content: '您今天已与120位BOSS沟通' } } },
      },
      { code: 1, message: '操作过于频繁' },
      { code: 2 },
      null,
      'network error',
    ]) {
      let calls = 0
      globalThis.fetch = (async () => {
        calls++
        if (typeof reply === 'string') throw Error(reply)
        return Response.json(reply)
      }) as typeof fetch
      await expect(sendPublishReq(data)).rejects.toThrow()
      expect(calls).toBe(1)
    }
  } finally {
    globalThis.fetch = original
  }
})
