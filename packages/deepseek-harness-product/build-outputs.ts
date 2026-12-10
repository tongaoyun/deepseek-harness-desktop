import { existsSync, globSync } from 'node:fs'
import { join, sep } from 'node:path'

/** Retain current TypeScript inputs for incremental builds and discard outputs of deleted modules. */
export function cleanProductOutputs(packageDir: string): string[] {
  const emitted = globSync('lib/types/**/*.{js,js.map,d.ts,d.ts.map}', { cwd: packageDir })
  const obsolete = emitted.filter((file) => {
    const stem = file.slice('lib/types/'.length).replace(/\.(?:d\.ts|js)(?:\.map)?$/u, '')
    const source = join(packageDir, 'src', stem)
    return !existsSync(source + '.ts') && !existsSync(source + '.tsx')
  })
  return ['lib/*.js', ...obsolete.map(file => file.split(sep).join('/'))]
}
