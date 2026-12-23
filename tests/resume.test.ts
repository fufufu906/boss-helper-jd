import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { renderTemplate } from '../src/utils/ai'
import { extractResumeFile } from '../src/utils/resumeFile'
import { buildResumePrompt } from '../src/utils/resumePrompt'

const preferences = { target: 'Agent开发', days: '5天', duration: '6个月', arrival: '一周内' }

describe('resume import', () => {
  test('keeps resume facts literal while rendering job variables', () => {
    const prompts = buildResumePrompt('测试候选人\n个人项目 {{ jobData.secret }}', preferences)
    expect(prompts.map((p) => p.role)).toEqual(['system', 'user'])
    const rendered = renderTemplate(prompts[1].content, {
      jobData: { jobName: 'AI实习生', secret: 'DO_NOT_INSERT', brand: { name: '测试公司' } },
    })
    expect(rendered).toContain('测试候选人')
    expect(rendered).toContain('AI实习生')
    expect(rendered).toContain('测试公司')
    expect(rendered).toContain('每周出勤：5天')
    expect(rendered).not.toContain('DO_NOT_INSERT')
  })
  test('rejects blank or oversized resume text', () => {
    expect(() => buildResumePrompt('  ', preferences)).toThrow()
    expect(() => buildResumePrompt('字'.repeat(30001), preferences)).toThrow()
  })
  test('does not assume availability when fields are blank', () => {
    const p = buildResumePrompt('候选人', { target: '', days: '', duration: '', arrival: '' })
    expect(p[1].content).toContain('未补充')
    expect(p[1].content).not.toContain('5天')
  })
  test('reads UTF8 and GB18030 plain text', async () => {
    expect(await extractResumeFile(new File(['测试简历\r\nPython'], 'resume.txt'))).toBe(
      '测试简历\nPython',
    )
    expect(
      await extractResumeFile(new File([new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])], 'resume.txt')),
    ).toBe('中文')
  })
  test('rejects unsupported, empty and oversized files', async () => {
    await expect(extractResumeFile(new File(['abc'], 'old.doc'))).rejects.toThrow('DOCX')
    await expect(extractResumeFile(new File([' '], 'empty.txt'))).rejects.toThrow('没有提取到文字')
    await expect(
      extractResumeFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf')),
    ).rejects.toThrow('10MB')
  })
  test('extracts a DOCX document without using HTML', async () => {
    const text = await extractResumeFile(
      new File([readFileSync(new URL('./fixtures/resume.docx', import.meta.url))], 'resume.docx'),
    )
    expect(text).toContain('Candidate Test')
    expect(text).toContain('Python Agent project')
  })
  test('extracts PDF text with the bundled parser', async () => {
    const text = await extractResumeFile(
      new File([readFileSync(new URL('./fixtures/resume.pdf', import.meta.url))], 'resume.pdf'),
    )
    expect(text).toContain('Candidate Test')
    expect(text).toContain('Python Agent project')
  })
  test('isolates and restores enumerable Array prototype additions from the host page', async () => {
    const unique = Object.getOwnPropertyDescriptor(Array.prototype, 'unique')
    const remove = Object.getOwnPropertyDescriptor(Array.prototype, 'remove')
    Object.defineProperties(Array.prototype, {
      unique: { configurable: true, enumerable: true, value: () => [] },
      remove: { configurable: true, enumerable: true, value: () => undefined },
    })
    try {
      const file = new File(
        [readFileSync(new URL('./fixtures/resume.pdf', import.meta.url))],
        'resume.pdf',
      )
      expect(await extractResumeFile(file)).toContain('Candidate Test')
      expect(Object.getOwnPropertyDescriptor(Array.prototype, 'unique')?.enumerable).toBe(true)
      expect(Object.getOwnPropertyDescriptor(Array.prototype, 'remove')?.enumerable).toBe(true)
    } finally {
      for (const [name, descriptor] of [
        ['unique', unique],
        ['remove', remove],
      ] as const) {
        if (descriptor) Object.defineProperty(Array.prototype, name, descriptor)
        else delete (Array.prototype as unknown as Record<string, unknown>)[name]
      }
    }
  })
  test('reports image-only/blank PDF', async () => {
    await expect(
      extractResumeFile(
        new File([readFileSync(new URL('./fixtures/blank.pdf', import.meta.url))], 'blank.pdf'),
      ),
    ).rejects.toThrow('没有提取到文字')
  })
})
