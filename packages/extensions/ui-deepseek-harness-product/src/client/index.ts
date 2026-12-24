import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-connectors/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { en, NS, zh } from '../locales.ts'
import {
  CAPABILITY_PANELS, EXTENSION_PANELS, panelIcon,
} from './DeepSeekHarnessCapabilitiesNavigation.tsx'
import * as Experts from '@deepseek-harness/product-experts/client'
import { DeepSeekHarnessSettingsMenu } from './DeepSeekHarnessSettingsMenu.tsx'
import { createHarnessActions } from './harness-actions.ts'
import { TaskLibraryInput } from './TaskLibraryInput.tsx'
import { LibraryArchive } from './LibraryArchive.tsx'
import { CompanyConnectors } from './CompanyConnectors.tsx'
import { createCompanyConnectors } from './company-connectors.ts'
import { CompanySubmissions } from './CompanySubmissions.tsx'
import { CompanyContentSubmission } from './CompanyContentSubmission.tsx'
import { LibraryPanel } from './LibraryPanel.tsx'
import { createLibraryMemory } from './library-memory.ts'
import { LibraryDocument } from './LibraryDocument.tsx'
import { officialDocuments } from './official-documents.ts'
import { observeEmployeeSession, productApi } from './product-api.ts'
import { createEmployeeSignInActions } from './employee-sign-in.ts'
import { EmployeeContent } from './EmployeeContent.tsx'
import { createElement, type PropsWithChildren } from 'react'

export const inject = [
  'slots', 'locale', 'sessions', 'uiWorkspace', 'conversation', 'commandUi',
]

const PANEL_COMPONENTS = {
  library: LibraryPanel,
} as const

/** Register DeepSeekHarness capability navigation in the official Harness sidebar. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'deepseek-harness-product: dictionaries')
  const t = ctx.locale.bind(NS)
  let employeeId: string | undefined
  ctx.effect(() => observeEmployeeSession(productApi(), (session) => {
    employeeId = session.authenticated ? session.employeeId : undefined
  }), 'deepseek-harness-product: current employee')
  const currentEmployee = () => employeeId
  const EmployeeAccess = ({ children }: PropsWithChildren) => createElement(EmployeeContent, { t, currentEmployee }, children)
  let openSubmission: Experts.SubmitContent | undefined
  let openSubmissions: (() => void) | undefined
  ctx.plugin(Experts, {
    PageAccess: EmployeeAccess,
    submitContent: productApi() ? (submission: Experts.ContentSubmission) => { openSubmission?.(submission) } : undefined,
    openSubmissions: productApi() ? () => { openSubmissions?.() } : undefined,
  })
  const employeeSignIn = createEmployeeSignInActions(ctx)
  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    // The browser slot facade assigns the product's shadowing rank. Supplying
    // a fixed value here bypasses that rank and can leave the official account
    // launcher as the winner when the product package is reloaded.
    name: 'settings.launcher', locale: NS,
    inject: () => employeeSignIn,
  }, DeepSeekHarnessSettingsMenu))
  const companyConnectors = createCompanyConnectors(t, ctx.locale)
  ctx.inject(['connectorEntries'], (scope) => {
    scope.effect(() => scope.connectorEntries.add(companyConnectors.source), 'deepseek-harness-product: company connectors')
    scope.slots.inject('connectors.entry', () => scope.slots.register({
      name: 'connectors.entry', locale: NS, inject: () => companyConnectors.face,
    }, CompanyConnectors))
  })
  ctx.inject(['documentPreviews'], (scope) => {
    const documents = officialDocuments(scope)
    scope.effect(() => scope.slots.registerFactory({
      name: 'product.library.document', scope: 'root', locale: 'sidebarDocumentPreview', inject: () => ({ documents }),
    }, LibraryDocument), 'product-library: document preview')
  })
  const actions = createHarnessActions(ctx)
  const libraryOpeners = new Map<SessionId, () => void>()
  ctx.effect(() => () => { libraryOpeners.clear() }, 'product-library: input openers')
  ctx.effect(() => ctx.commandUi.register({
    name: 'library', label: () => t('libraryChooseFiles'), icon: IconDatabaseOutlineRegular,
    available: session => libraryOpeners.has(session.sessionId) && ctx.sessions.subagentAddress(session.sessionId) === undefined,
    ui: { kind: 'action', run: (session) => { libraryOpeners.get(session.sessionId)?.() } },
  }), 'product-library: Add menu')
  ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
    name: 'conversation.input.overlay', id: 'product-library', order: 10, locale: NS,
    inject: sessionId => ({
      attachLibraryFiles: (id, entries, signal) => actions.attachLibraryFiles(id, entries, signal),
      openEmployeeSignIn: employeeSignIn.openEmployeeSignIn,
      focusInput: () => {
        const binding = ctx.sessions.binding(sessionId)
        if (binding) ctx.conversation.input.for(binding.ctx).focus()
      },
      subscribeOpen: (listener: () => void) => {
        libraryOpeners.set(sessionId, listener)
        return () => { if (libraryOpeners.get(sessionId) === listener) libraryOpeners.delete(sessionId) }
      },
    }),
  }, TaskLibraryInput))
  ctx.slots.inject('deliverables.file.actions', () => ctx.slots.register({
    name: 'deliverables.file.actions', id: 'product-library-archive', order: 10, locale: NS,
  }, LibraryArchive))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'product-content-submission', locale: NS,
    inject: () => ({ subscribeSubmission: (listener: Experts.SubmitContent) => {
      openSubmission = listener
      return () => { if (openSubmission === listener) openSubmission = undefined }
    } }),
  }, CompanyContentSubmission))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'product-content-submissions', locale: NS,
    inject: () => ({ subscribeSubmissions: (listener: () => void) => {
      openSubmissions = listener
      return () => { if (openSubmissions === listener) openSubmissions = undefined }
    } }),
  }, CompanySubmissions))

  for (const [index, panel] of EXTENSION_PANELS.entries()) {
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: panel.id, order: -39 + index, locale: NS,
      label: () => t(panel.labelKey),
    }, panelIcon(panel.icon)))
  }

  const libraryMemory = createLibraryMemory()
  for (const [index, panel] of CAPABILITY_PANELS.entries()) {
    const Component = PANEL_COMPONENTS[panel.labelKey]
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main', key: panel.id, locale: NS, inject: () => ({
        libraryMemory,
        startLibraryCreation: () => { ctx.uiWorkspace.startSession(undefined, { prompt: t('libraryPrompt'), whenDraftExists: 'append' }) },
        openLibrarySource: (sessionId: string) => { ctx.uiWorkspace.openSession(sessionId as SessionId) },
      }),
    }, props => createElement(EmployeeAccess, null, createElement(Component, props))))
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: panel.id, order: -37 + index, locale: NS,
      label: () => t(panel.labelKey),
    }, panelIcon(panel.icon)))
  }
}
