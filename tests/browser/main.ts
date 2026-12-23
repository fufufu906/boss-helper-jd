import { extractResumeFile } from '../../src/utils/resumeFile'

const input = document.querySelector<HTMLInputElement>('#resume')!
const result = document.querySelector<HTMLPreElement>('#result')!
input.addEventListener('change', async () => {
  try {
    const text = await extractResumeFile(input.files![0])
    result.textContent = `ok:${text.length}:${text.includes('LangGraph')}`
  } catch (error) {
    result.textContent = `error:${error instanceof Error ? `${error.name}:${error.message}:${error.stack}` : String(error)}`
  }
})
