import { resolve } from 'node:path'

export default {
  build: {
    emptyOutDir: true,
    outDir: resolve(__dirname, 'production'),
    lib: {
      entry: resolve(__dirname, 'production-entry.ts'),
      name: 'ResumeParserTest',
      formats: ['iife'],
      fileName: () => 'parser.js',
    },
  },
}
