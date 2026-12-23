const samplePhone = '138' + '1234' + '5678'
import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'

import { defaultFormData } from '../src/composables/conf/info'
import type { FormData } from '../src/types/formData'
import { selectResume, setAutoState } from '../src/utils/autoResume'
import { confirmedResume, matchPrompt } from '../src/utils/jobMatch'
import {
  currentPresetKey,
  importResumes,
  listPresets,
  presetKey,
  type LocalPresets,
} from '../src/utils/resumePresets'
function memory() {
  const data = new Map<string, unknown>()
  data.set(currentPresetKey, 'default')
  const db: LocalPresets = {
    async read<T>(key: `local:${string}`, fallback: T) {
      return structuredClone((data.get(key) as T) ?? fallback)
    },
    async write(key, value) {
      data.set(key, structuredClone(value))
    },
  }
  return db
}
const textFile = (name: string, word: string) =>
  new File(
    [
      '教育背景\n某学校\n项目经历\n' +
        word +
        '\n专业技能\n调试和编写脚本\n' +
        samplePhone +
        '\nabc@example.com',
    ],
    name + '.txt',
  )
const base = structuredClone(defaultFormData)
base.aiGreeting.enable = true
base.aiGreeting.model = 'chosen'
base.aiFiltering.enable = true
base.customGreeting.enable = true
base.customGreeting.value = '旧模板'
test('多个文件分别保存，互不覆盖，原设置和当前选择保留', async () => {
  const db = memory()
  await db.write(presetKey('default'), base)
  const names = ['产品岗', '开发岗', '测评岗']
  const inputs = names.map((name, i) => textFile(name, '独立项目' + i))
  const { imported } = await importResumes(inputs, base, db)
  expect(imported.map((v) => v.label)).toEqual(names.map((n) => 'AI ' + n))
  expect(await db.read(currentPresetKey, '')).toBe('default')
  expect(await db.read(presetKey('default'), null)).toEqual(base)
  for (let i = 0; i < 3; i++) {
    const current = await db.read<FormData>(presetKey(imported[i]!.value), base)
    const text = confirmedResume(current.aiGreeting.prompt)
    expect(text).toContain('独立项目' + i)
    expect(text).not.toContain('独立项目' + ((i + 1) % 3))
    expect(text).not.toContain(samplePhone)
    expect(text).not.toContain('example.com')
    expect(current.aiGreeting.resumeDraft!.preferences.days).toBe('')
    expect(current.aiGreeting.model).toBe('chosen')
    expect(current.aiGreeting.enable).toBe(false)
    expect(current.customGreeting.enable).toBe(false)
    expect(current.aiFiltering.enable).toBe(false)
    expect(matchPrompt(current.aiFiltering.match!, text)[1]!.content).toContain('独立项目' + i)
  }
  const again = await importResumes(inputs, base, db)
  expect(again.existing).toHaveLength(3)
  expect(await listPresets(db)).toHaveLength(4)
})
test('同名不同内容保留两个版本，换文件名后内容重复不再保存', async () => {
  const db = memory()
  const result = await importResumes(
    [textFile('后端', '订单'), textFile('后端', '库存'), textFile('产品', '订单')],
    base,
    db,
  )
  expect(result.imported.map((x) => x.label)).toEqual(['AI 开发岗', 'AI 开发岗 (2)'])
  expect(result.existing.length).toBe(1)
})
test('批次含无法提取的文件时不修改原预设', async () => {
  const db = memory()
  await expect(
    importResumes([textFile('产品', '模块'), new File([' '], '空文件.txt')], base, db),
  ).rejects.toThrow()
  expect(await listPresets(db)).toHaveLength(1)
})

test('the three public example files select different profiles for the same job title', async () => {
  const db = memory()
  const docs = await readFile(new URL('../examples/README.md', import.meta.url), 'utf8')
  const examples = Array.from(docs.matchAll(/^\| (.+?) \| (AI (?:开发|产品|测评)岗) \|$/gm))
  expect(examples).toHaveLength(3)
  const files = await Promise.all(
    examples.map(async ([, , name]) => {
      const path = new URL('../examples/' + name + '.txt', import.meta.url)
      return new File([await readFile(path, 'utf8')], name + '.txt')
    }),
  )
  const { imported } = await importResumes(files, defaultFormData, db)
  expect(imported).toHaveLength(3)
  const state = await setAutoState(db, true)
  if (!state.enabled || !state.pool) throw new Error('Example resumes not ready')
  for (const [, desc, label] of examples) {
    expect(
      selectResume(state.pool, { jobName: 'AI 客服助手实习生', jobDescription: desc! }).candidate
        .label,
    ).toBe(label!)
  }
})
