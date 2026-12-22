/**
 * Generate source-plane Remote metadata from the actual Host methods with the native Typert compiler.
 * The generator is imported from its compiled modules: its bundle is built concurrently with this package.
 */
import { FaceModelEmitter, WorkspaceAnalyzer, findWorkspaceRoot } from '../../../typert/generator/lib/types/index.js'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import ts from 'typescript'

/** Generate or verify this package's source-plane contracts.
 * @param check Reject stale generated files instead of rewriting them.
 */
export async function generateExpertRemote(check = false): Promise<void> {
  const packageRoot = fileURLToPath(new URL('../', import.meta.url))
  const root = findWorkspaceRoot(packageRoot)
  const output = join(packageRoot, 'src/generated')
  const temporary = await mkdtemp(join(tmpdir(), 'experts-typert-'))
  try {
    const aggregate = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.host.json'), {}, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')) },
    })
    if (!aggregate) throw new Error('Host aggregate is unavailable')
    const config = join(temporary, 'tsconfig.json')
    await writeFile(config, JSON.stringify({
      extends: join(root, 'tsconfig.base.json'), files: [],
      references: [...(aggregate.projectReferences ?? []).map(item => ({ path: item.path })),
        { path: join(packageRoot, '../product/tsconfig.json') }, { path: join(packageRoot, 'tsconfig.json') }],
    }))
    const model = new WorkspaceAnalyzer({ root, hostConfig: config, packages: ['@deepseek-harness/product-experts'],
      faces: ['host'], checkDiagnostics: false }).analyze()
    const face = model.faces[0]
    if (!face) throw new Error('Experts Host model is missing')
    const artifact = new FaceModelEmitter(face).emit('@deepseek-harness/product-experts')
    if (!artifact.remote) throw new Error('Experts Remote methods are missing')
    const generated = {
      'typert.host.js': artifact.js,
      'typert.host.d.ts': artifact.dts.replace('export declare const TYPERT:',
        '/** Native Host metadata generated from the service declarations. */\nexport declare const TYPERT:'),
      'typert.remote-client.js': artifact.remote.js,
      // Sharing the first line keeps the declaration map's line numbers.
      'typert.remote-client.d.ts': '/* oxlint-disable */ ' + artifact.remote.dts.replace('\n\nexport declare const TYPERT_REMOTE:',
        '\n/** Native expert management methods generated from the Host service. */\nexport declare const TYPERT_REMOTE:'),
      'typert.remote-client.d.ts.map': artifact.remote.dtsMap,
    }
    await mkdir(output, { recursive: true })
    for (const [name, content] of Object.entries(generated)) {
      const target = join(output, name)
      if (check) {
        if (await readFile(target, 'utf8') !== content) throw new Error(`Stale generated Remote metadata: ${target}`)
      } else await writeFile(target, content)
    }
    console.log('Experts Remote metadata is current')
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await generateExpertRemote(process.argv.includes('--check'))
