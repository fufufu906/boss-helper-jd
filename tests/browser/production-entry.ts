import { extractResumeFile } from '../../src/utils/resumeFile'

;(window as typeof window & { extractResumeFile?: typeof extractResumeFile }).extractResumeFile =
  extractResumeFile
