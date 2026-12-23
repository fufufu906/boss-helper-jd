import { cleanResumeText, MAX_RESUME_CHARS } from './resumePrompt'

async function withCleanArrayPrototype<T>(callback: () => Promise<T>): Promise<T> {
  const enumerable = Object.entries(Object.getOwnPropertyDescriptors(Array.prototype)).filter(
    ([, descriptor]) => descriptor.enumerable,
  )
  if (!enumerable.length) return await callback()

  const changed: Array<[string, PropertyDescriptor]> = []
  try {
    for (const [name, descriptor] of enumerable) {
      if (!descriptor.configurable) {
        throw new Error(`页面给数组添加了不可隔离的属性 ${name}，请把简历另存为DOCX后重试。`)
      }
      Object.defineProperty(Array.prototype, name, { ...descriptor, enumerable: false })
      changed.push([name, descriptor])
    }
    return await callback()
  } finally {
    for (const [name, descriptor] of changed) {
      Object.defineProperty(Array.prototype, name, descriptor)
    }
  }
}

export async function extractResumeFile(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) throw new Error('文件超过10MB，请压缩或导出较小的简历。')
  const extension = file.name.split('.').pop()?.toLowerCase()
  let text: string
  if (extension === 'txt' || extension === 'md') {
    const bytes = await file.arrayBuffer()
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      text = new TextDecoder('gb18030').decode(bytes)
    }
  } else if (extension === 'docx') {
    const mammoth = await import('mammoth/mammoth.browser')
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    text = result.value
  } else if (extension === 'pdf') {
    // PDF.js 3.x uses a classic bundle that is compatible with the injected
    // IIFE used by this extension. Newer ESM workers fail in the BOSS page realm.
    const pdf = await import('pdfjs-dist/legacy/build/pdf.js')
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.js')
    ;(globalThis as typeof globalThis & { pdfjsWorker?: unknown }).pdfjsWorker = worker
    const bytes = new Uint8Array(await file.arrayBuffer())
    text = await withCleanArrayPrototype(async () => {
      const loading = pdf.getDocument({
        data: bytes,
        isEvalSupported: false,
        useWorkerFetch: false,
        disableFontFace: true,
      })
      try {
        const doc = await loading.promise
        if (doc.numPages > 30) throw new Error('简历超过30页，请仅保留求职所需的页面。')
        const pages: string[] = []
        for (let pageIndex = 1; pageIndex <= doc.numPages; pageIndex++) {
          const page = await doc.getPage(pageIndex)
          const content = await page.getTextContent()
          pages.push(
            content.items
              .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
              .join(''),
          )
          page.cleanup()
        }
        return pages.join('\n\n')
      } catch (err) {
        if (err instanceof Error && err.name === 'PasswordException') {
          throw new Error('PDF有密码保护，请先导出无密码版本。')
        }
        throw err
      } finally {
        await loading.destroy()
      }
    })
  } else {
    throw new Error('支持PDF、DOCX、TXT和MD。旧版DOC请另存为DOCX。')
  }
  text = cleanResumeText(text)
  if (!text) throw new Error('没有提取到文字。扫描件或图片简历请先转成文字，或直接粘贴简历。')
  if (text.length > MAX_RESUME_CHARS) throw new Error('简历文字超过30000字，请精简文件后导入。')
  return text
}
