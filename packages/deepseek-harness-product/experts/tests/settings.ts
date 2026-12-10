import { SettingsConflictError, type SettingsDescriptor, type SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { expertSettingsNamespace } from '../src/settings.ts'
import { type AgencySettings, type ExpertSettingsStore, validateAgencySettings } from '../src/expert-library.ts'
import schema from '@deepseek-ai/schemastery'

const personalSettingsSchema = schema.object({
  enabled: schema.array(schema.string()).default([]),
  customExperts: schema.array(schema.any()).default([]),
  customTeams: schema.array(schema.any()).default([]),
  enabledTeams: schema.array(schema.string()).default([]),
})

interface Registration {
  parse: (section: Record<string, unknown>) => unknown
  resolved: unknown
  revision: number
}

/** 测试替身只保留插件实际依赖的注册、修订号和持久化语义。 */
export class MemorySettings {
  readonly writable = true
  disk: Record<string, unknown> = {}
  fail = false
  private readonly document: Record<string, unknown>
  private readonly registrations = new Map<string, Registration>()
  private readonly queues = new Map<string, Promise<void>>()

  constructor(document: Record<string, unknown> = {}) {
    this.document = structuredClone(document)
  }

  configure(): () => void { return () => {} }

  volatileConfig() {
    this.register('agency-agents', value => value)
    return { personalLibraries: { get: () => (this.get('agency-agents') as { personalLibraries?: Record<string, unknown> }).personalLibraries ?? {} } }
  }

  personalStore(ns: string): ExpertSettingsStore {
    this.register(ns, (section) => {
      const settings: AgencySettings = personalSettingsSchema(section)
      validateAgencySettings(settings)
      return settings
    })
    return {
      read: () => this.get(ns) as AgencySettings,
      revision: () => this.registrations.get(ns)!.revision,
      mutate: (ops, revision) => this.mutate(ns, ops, revision),
    }
  }

  register(ns: string, parse: Registration['parse']): void {
    this.registrations.set(ns, { parse, resolved: parse(this.section(ns) ?? {}), revision: 0 })
  }

  get(ns: string): unknown {
    return this.registrations.get(ns)?.resolved
  }

  describe(): SettingsDescriptor[] {
    return [...this.registrations.entries()].map(([ns, registration]) => ({
      ns: expertSettingsNamespace(ns), revision: registration.revision, autoGenerate: false, schema: {},
      value: structuredClone(registration.resolved), applies: 'live',
    }))
  }

  mutate(ns: string, ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<void> {
    const previous = this.queues.get(ns) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(() => {
      const registration = this.registrations.get(ns)
      if (registration === undefined) throw new Error(`settings namespace "${ns}" is not registered`)
      if (expectedRevision !== undefined && expectedRevision !== registration.revision) {
        throw new SettingsConflictError(expertSettingsNamespace(ns), expectedRevision, registration.revision)
      }
      const section = structuredClone(this.section(ns) ?? {})
      for (const op of ops) applyPath(section, op)
      const next = registration.parse(section)
      if (this.fail) throw new Error('disk full')
      this.disk[ns] = structuredClone(section)
      this.document[ns] = section
      registration.resolved = next
      registration.revision += 1
    })
    this.queues.set(ns, run)
    return run
  }

  private section(ns: string): Record<string, unknown> | undefined {
    const section = this.document[ns]
    if (section === undefined) return undefined
    if (section === null || typeof section !== 'object' || Array.isArray(section)) {
      throw new TypeError(`settings section "${ns}" must be an object`)
    }
    return section as Record<string, unknown>
  }
}

function applyPath(section: Record<string, unknown>, op: SettingsPathOp): void {
  const [head, ...rest] = op.path
  if (head === undefined) return
  if (rest.length === 0) {
    if (op.op === 'unset') Reflect.deleteProperty(section, head)
    else section[head] = op.value
    return
  }
  const child = section[head]
  const next = child !== null && typeof child === 'object' && !Array.isArray(child)
    ? child as Record<string, unknown>
    : {}
  section[head] = next
  applyPath(next, { ...op, path: rest })
}
