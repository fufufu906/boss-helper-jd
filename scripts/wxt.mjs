import { build, prepare } from 'wxt'

// The UI plugin may keep file watchers alive after WXT finishes on Windows.
// Only end the one-shot process after all type generation or bundling has settled.
const task = process.argv[2]
if (task === 'prepare') await prepare({ browser: 'chrome' })
else if (task === 'build') await build({ browser: 'chrome' })
else throw new Error('Expected prepare or build')
process.exit(0)
