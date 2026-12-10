/** Product controls over the native Harness UI; only the enterprise transport is replaced. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { builtinCapabilityPatches } from '../../../packages/deepseek-harness-product/desktop/src/builtin-capabilities.ts'
import { launchWebScaffold, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { controlIsUnclipped, newEnglishPage, REPO_ROOT } from './support.ts'

async function boot(invoke: (method: string, payload?: unknown) => Promise<unknown>,
  getSession = async (): Promise<unknown> => ({ authenticated: true, employeeId: 'employee-fixture', displayName: 'Control reviewer' }),
  initialize?: (home: string, scaffold: WebScaffold) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'product-control-focus-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const overlay = join(root, 'product.patch.yml')
  await writeFile(overlay, JSON.stringify(builtinCapabilityPatches()))
  const scaffold = await launchWebScaffold({ firstUse: true, profile: { packages: [] },
    extraInstallAnchors: [join(REPO_ROOT, 'packages/deepseek-harness-product/desktop/package.json')],
    extraOverlayPath: [overlay, join(REPO_ROOT, 'packages/extensions/ui-deepseek-harness-product/cordis.patch.yml'),
      join(REPO_ROOT, 'apps/web/tests/pin-browse-picker.overlay.yml')],
  })
  onTestFinished(() => scaffold.close())
  await initialize?.(scaffold.harnessHome, scaffold)
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  page.setDefaultTimeout(10_000)
  const tripwire = watchConsole(page)
  await page.exposeFunction('__controlInvoke', async (method: string, payload?: unknown) => method === 'auth.getSession'
    ? getSession() : invoke(method, payload))
  await page.addInitScript(() => {
    const api = globalThis as typeof globalThis & { __controlInvoke(method: string, payload?: unknown): Promise<unknown> }
    Object.defineProperty(globalThis, 'dshDesktop', { value: { extensions: {
      invoke: async (_namespace: string, method: string, payload?: unknown) => {
        let result = await api.__controlInvoke(method, payload)
        if (typeof result === 'object' && result !== null && 'fixtureFailure' in result) return { ok: false, failure: result.fixtureFailure }
        if (method === 'library.files.preview.read' && typeof result === 'object' && result !== null
          && 'data' in result && Array.isArray(result.data)) result = { ...result, data: Uint8Array.from(result.data) }
        return { ok: true, result }
      }, cancel: () => {}, subscribe: (_namespace: string, listener: (event: { type: string; payload?: unknown }) => void) => {
        const receive = (event: Event) => {
          if (!(event instanceof CustomEvent)) return
          const detail: unknown = event.detail
          if (typeof detail === 'object' && detail !== null && 'type' in detail && typeof detail.type === 'string') {
            listener({ type: detail.type, ...'payload' in detail ? { payload: detail.payload } : {} })
          }
        }
        globalThis.addEventListener('control-product-event', receive)
        return () => { globalThis.removeEventListener('control-product-event', receive) }
      },
    } } })
  })
  await page.goto(scaffold.authenticatedUrl)
  onTestFinished(() => { expect(tripwire.pageErrors).toEqual([]) })
  return page
}

/** Finish native first-session autofocus before exercising a product dialog over the resident composer. */
async function waitForInitialComposer(page: Page): Promise<void> {
  await expect.poll(() => page.locator('[data-composer-input][contenteditable="true"]').evaluateAll(nodes =>
    nodes.some(node => node === document.activeElement)), { timeout: 10_000 }).toBe(true)
}

it.each(['light', 'dark'] as const)('keeps company submission controls and failure layout stable through inspection and submission retries (%s)', async (theme) => {
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers<undefined>())
  onTestFinished(() => { gates.forEach((gate) => { gate.resolve(undefined) }) })
  let reads = 0, writes = 0
  const page = await boot(async (method) => {
    if (method === 'content.submissions.inspect') {
      const attempt = reads++
      await gates[attempt]?.promise
      return attempt === 0 ? { fixtureFailure: { code: 'SERVER_ERROR', message: 'Private inspection diagnostic', retryable: true, resources: [] } }
        : { status: null }
    }
    if (method === 'content.submissions.submit') {
      const attempt = writes++
      await gates[attempt + 2]?.promise
      return attempt === 0 ? { fixtureFailure: { code: 'SERVER_ERROR', message: 'Private submission diagnostic', retryable: true, resources: [] } }
        : { status: 'SUBMITTED', reviewNote: '' }
    }
    throw new Error(`Unexpected content submission method: ${method}`)
  })
  await waitForInitialComposer(page)
  await page.emulateMedia({ colorScheme: theme })
  await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('dsh:company-content-submit', { cancelable: true, detail: {
      name: 'Company submission stability',
      prepare: async () => ({ resourceKey: 'experts/stability', files: { 'experts/stability/config/SOUL.md': 'ZmlsZQ==' } }),
    } }))
  })
  const dialog = page.getByRole('dialog', { name: 'Submit for publication', exact: true })
  const action = dialog.locator('button[aria-busy]')
  const close = dialog.getByRole('button', { name: 'Close', exact: true }).last()
  await expect.poll(() => reads).toBe(1)
  const originalAction = await action.elementHandle(), originalClose = await close.elementHandle()
  const geometry = async () => Promise.all([dialog, action, close].map(control => control.boundingBox()))
  const initial = await geometry()
  gates[0]!.resolve(undefined)
  const notice = dialog.getByRole('alert')
  await notice.waitFor()
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await geometry()).toEqual(initial)
  const failedNotice = await notice.elementHandle()
  await action.press('Enter')
  await expect.poll(() => reads).toBe(2)
  expect(await geometry()).toEqual(initial)
  expect(await notice.evaluate((node, previous) => node === previous, failedNotice)).toBe(true)
  await page.keyboard.press('Enter'); await page.keyboard.press(' ')
  expect(reads).toBe(2)
  gates[1]!.resolve(undefined)
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await notice.count()).toBe(0)
  expect(await action.evaluate((node, previous) => node === previous && node === document.activeElement, originalAction)).toBe(true)
  expect((await action.boundingBox())?.width).toBe(initial[1]?.width)
  expect(await close.evaluate((node, previous) => node === previous, originalClose)).toBe(true)
  const prepared = await geometry()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(1)
  expect(await geometry()).toEqual(prepared)
  gates[2]!.resolve(undefined)
  await notice.waitFor()
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await geometry()).toEqual(prepared)
  const writeNotice = await notice.elementHandle()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(2)
  expect(await geometry()).toEqual(prepared)
  expect(await notice.evaluate((node, previous) => node === previous, writeNotice)).toBe(true)
  await page.keyboard.press('Enter'); await page.keyboard.press(' ')
  expect(writes).toBe(2)
  await capture(page, `company-submission-retry-${theme}`, dialog, action)
  gates[3]!.resolve(undefined)
  await dialog.getByRole('status').waitFor()
  expect(await close.evaluate(node => node === document.activeElement)).toBe(true)
  expect(await action.evaluate((node, previous) => node === previous
    && node instanceof HTMLButtonElement && node.disabled, originalAction)).toBe(true)
  expect(await notice.count()).toBe(0)
  expect(await dialog.textContent()).not.toContain('Private')
})

it.each(['light', 'dark'] as const)('keeps feedback form geometry, draft and focus through submission results (%s)', async (theme) => {
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers<undefined>())
  onTestFinished(() => { gates.forEach((gate) => { gate.resolve(undefined) }) })
  let writes = 0
  const page = await boot(async (method) => {
    if (method !== 'support.feedback.submit') throw new Error(`Unexpected feedback geometry method: ${method}`)
    const attempt = writes++
    await gates[attempt]?.promise
    return attempt === 2 ? { id: 'geometry-receipt' }
      : { fixtureFailure: { code: 'SERVER_ERROR', message: 'Private feedback diagnostic', retryable: true, resources: [] } }
  })
  await waitForInitialComposer(page)
  await page.getByRole('button', { name: 'Control reviewer', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Feedback', exact: true }).click()
  await page.emulateMedia({ colorScheme: theme })
  await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
  const dialog = page.getByRole('dialog', { name: 'Feedback', exact: true })
  const input = dialog.getByRole('textbox', { name: 'Message', exact: true })
  const category = dialog.getByRole('combobox', { name: 'Category', exact: true })
  await dialog.getByRole('button', { name: 'Submit feedback', exact: true }).waitFor()
  const action = dialog.locator('button[aria-busy]').last()
  const close = dialog.getByRole('button', { name: 'Close', exact: true }).last()
  const draft = 'Keep the feedback draft and its reading position.\n'.repeat(30)
  await input.fill(draft)
  await input.evaluate((node) => { if (node instanceof HTMLTextAreaElement) { node.setSelectionRange(3, 9); node.scrollTop = 48 } })
  const originalInput = await input.elementHandle(), originalAction = await action.elementHandle()
  const originalCategory = await category.elementHandle(), originalClose = await close.elementHandle()
  const geometry = async () => Promise.all([dialog, action, close, category, input].map(control => control.boundingBox()))
  const before = await geometry()
  const scroll = await input.evaluate(node => node.scrollTop)
  await action.press('Enter')
  await expect.poll(() => writes).toBe(1)
  expect(await geometry()).toEqual(before)
  await page.keyboard.press('Enter'); await page.keyboard.press(' ')
  expect(writes).toBe(1)
  gates[0]!.resolve(undefined)
  const notice = dialog.getByRole('alert')
  await notice.waitFor()
  expect(await geometry()).toEqual(before)
  const originalNotice = await notice.elementHandle()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(2)
  expect(await geometry()).toEqual(before)
  expect(await notice.evaluate((node, previous) => node === previous, originalNotice)).toBe(true)
  gates[1]!.resolve(undefined)
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await geometry()).toEqual(before)
  expect(await action.evaluate((node, previous) => node === previous && node === document.activeElement, originalAction)).toBe(true)
  expect(await input.evaluate((node, previous) => node === previous, originalInput)).toBe(true)
  expect(await category.evaluate((node, previous) => node === previous, originalCategory)).toBe(true)
  expect(await close.evaluate((node, previous) => node === previous, originalClose)).toBe(true)
  expect(await input.inputValue()).toBe(draft)
  expect(await input.evaluate(node => node instanceof HTMLTextAreaElement
    ? [node.selectionStart, node.selectionEnd, node.scrollTop] : [])).toEqual([3, 9, scroll])
  await capture(page, `feedback-submit-stability-${theme}`, dialog, action)
  await page.emulateMedia({ colorScheme: theme })
  await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
  const retry = await geometry()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(3)
  gates[2]!.resolve(undefined)
  await dialog.getByRole('status').waitFor()
  expect(await geometry()).toEqual(retry)
  expect(await input.evaluate(node => node === document.activeElement)).toBe(true)
  expect(await input.inputValue()).toBe('')
  expect(await dialog.getByRole('alert').count()).toBe(0)
  expect(await dialog.textContent()).not.toContain('Private feedback diagnostic')
})

it('retains native paste insertion and the feedback caret when text includes screenshots', async () => {
  const page = await boot(async () => [])
  await waitForInitialComposer(page)
  await page.getByRole('button', { name: 'Control reviewer', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Feedback', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Feedback', exact: true })
  const input = dialog.getByRole('textbox', { name: 'Message', exact: true })
  await input.fill('BeforeAfter')
  const original = await input.elementHandle()
  const bytes = [...await page.screenshot()]
  await input.evaluate((node, data) => {
    if (!(node instanceof HTMLTextAreaElement)) throw new Error('Expected feedback textarea')
    node.setSelectionRange(6, 6)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', ' middle ')
    clipboardData.items.add(new File([new Uint8Array(data)], 'paste.png', { type: 'image/png' }))
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, bytes)
  await dialog.getByRole('img', { name: 'paste.png', exact: true }).waitFor()
  expect(await input.inputValue()).toBe('Before middle After')
  expect(await input.evaluate((node, previous) => node === previous && node === document.activeElement, original)).toBe(true)
  expect(await input.evaluate(node => node instanceof HTMLTextAreaElement
    ? [node.selectionStart, node.selectionEnd] : [])).toEqual([14, 14])
  await page.keyboard.type('caret ')
  expect(await input.inputValue()).toBe('Before middle caret After')
  await capture(page, 'feedback-mixed-paste', dialog, input)
})

it.each((['light', 'dark'] as const).map(theme => ({ theme, catalog: 'library' })))(
  'retains shared employee sign-in focus and layout across $catalog authorization retries ($theme)', async ({ theme, catalog }) => {
    const initial = Promise.withResolvers<undefined>(), retried = Promise.withResolvers<undefined>()
    const accepted = Promise.withResolvers<undefined>()
    onTestFinished(() => { initial.resolve(undefined); retried.resolve(undefined); accepted.resolve(undefined) })
    let writes = 0, authenticated = false
    const page = await boot(async (method) => {
      if (method === 'library.list' || method === 'library.files.list') return { data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 }
      if (method === 'auth.ensureDingTalk') {
        const attempt = ++writes
        if (attempt === 1) await initial.promise
        if (attempt === 2) await retried.promise
        if (attempt === 3) {
          await accepted.promise
          authenticated = true
          await page.evaluate(() => { dispatchEvent(new CustomEvent('control-product-event', { detail: {
            type: 'session.changed', payload: { authenticated: true, employeeId: 'reviewer', displayName: 'Signed-in reviewer' },
          } })) })
          return { authenticated: true }
        }
        return { fixtureFailure: { code: 'SERVER_ERROR', message: 'Private sign-in diagnostic', retryable: true, resources: [] } }
      }
      throw new Error(`Unexpected employee retry method: ${method}`)
    }, async () => ({ authenticated, ...authenticated ? { employeeId: 'reviewer', displayName: 'Signed-in reviewer' } : {} }))
    await page.emulateMedia({ colorScheme: theme })
    const initialPrompt = page.getByRole('dialog', { name: 'Sign in to DeepSeek Harness', exact: true })
    await initialPrompt.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(writes).toBe(0)
    await page.getByRole('button', { name: 'Libraries', exact: true }).click()
    const opener = page.getByRole('button', { name: 'Sign in with DingTalk', exact: true })
    const originalOpener = await opener.elementHandle()
    await opener.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Sign in to DeepSeek Harness', exact: true })
    const notice = dialog.getByRole('alert')
    const waiting = dialog.getByRole('button', { name: 'Waiting for DingTalk…', exact: true })
    await waiting.waitFor()
    await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
    const initialBounds = await waiting.boundingBox(), initialDialogBounds = await dialog.boundingBox()
    initial.resolve(undefined)
    await notice.waitFor()
    const action = dialog.getByRole('button', { name: 'Sign in with DingTalk', exact: true })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    const original = await action.elementHandle(), originalNotice = await notice.elementHandle()
    const originalCancel = await cancel.elementHandle()
    const bounds = await action.boundingBox(), cancelBounds = await cancel.boundingBox(), dialogBounds = await dialog.boundingBox()
    expect(bounds).toEqual(initialBounds)
    expect(dialogBounds).toEqual(initialDialogBounds)
    const style = await action.evaluate(node => [getComputedStyle(node).opacity,
      getComputedStyle(node).backgroundColor, getComputedStyle(node).color])
    await action.press('Enter')
    await expect.poll(() => writes).toBe(2)
    expect(await notice.evaluate((node, previous) => node === previous, originalNotice)).toBe(true)
    expect(await waiting.evaluate((node, previous) => node === previous && node === document.activeElement, original)).toBe(true)
    expect(await waiting.evaluate(node => [getComputedStyle(node).opacity,
      getComputedStyle(node).backgroundColor, getComputedStyle(node).color])).toEqual(style)
    expect(await waiting.boundingBox()).toEqual(bounds)
    expect(await cancel.boundingBox()).toEqual(cancelBounds)
    expect(await dialog.boundingBox()).toEqual(dialogBounds)
    expect(await cancel.evaluate((node, previous) => node === previous, originalCancel)).toBe(true)
    await page.keyboard.press('Enter'); await page.keyboard.press(' ')
    expect(writes).toBe(2)
    await capture(page, `employee-sign-in-retry-${catalog}-${theme}`, dialog, waiting)
    await page.emulateMedia({ colorScheme: theme })
    await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
    retried.resolve(undefined)
    await action.waitFor()
    expect(await notice.evaluate((node, previous) => node === previous, originalNotice)).toBe(true)
    expect(await action.evaluate((node, previous) => node === previous && node === document.activeElement, original)).toBe(true)
    await action.press('Enter')
    await expect.poll(() => writes).toBe(3)
    await cancel.focus()
    accepted.resolve(undefined)
    await dialog.waitFor({ state: 'hidden' })
    const employee = page.getByRole('button', { name: 'Signed-in reviewer', exact: true })
    await page.screenshot({ path: join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus',
      `employee-sign-in-return-${catalog}-${theme}.png`) })
    const destination = theme === 'light' ? employee : page.getByRole('region', {
      name: catalog === 'connectors' ? 'Connectors' : 'Libraries', exact: true,
    }).filter({ has: page.getByRole('heading', { level: 1 }) })
    await destination.waitFor()
    await expect.poll(() => destination.evaluate(node =>
      node === document.activeElement || node.contains(document.activeElement),
    )).toBe(true)
    expect(await page.getByRole('alert').count()).toBe(0)
    expect(await opener.count()).toBe(0)
    expect(await page.evaluate(previous => previous?.isConnected, originalOpener)).toBe(false)
    expect(await page.locator('body').textContent()).not.toContain('Private sign-in diagnostic')
  },
)

it.each([{ theme: 'light', width: 1440 }, { theme: 'dark', width: 390 }] as const)(
  'keeps member mutation progress local without changing adjacent tabs ($theme, $width)', async ({ theme, width }) => {
    const now = '2026-11-18T01:00:00Z'
    let library = { id: '11111111-1111-4111-8111-111111111111', name: 'Shared review files', scope: 'TEAM',
      ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true, version: 1, createdAt: now, updatedAt: now }
    const owner = { subjectType: 'EMPLOYEE', subjectId: library.ownerId, name: 'Control reviewer', role: 'OWNER' }
    let member = { subjectType: 'EMPLOYEE', subjectId: 'bob', name: 'Bob', role: 'VIEWER' }, removed = false
    const others = Array.from({ length: 10 }, (_, index) => ({ ...member, subjectId: `other-${index}`, name: `Other reviewer ${index}` }))
    const listing = (data: readonly unknown[]) => ({
      data, pageIndex: 1, pageSize: 20, totalCount: data.length, totalPages: data.length ? 1 : 0,
    })
    let writes = 0, waiting: Promise<unknown> | undefined
    const gates: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
    onTestFinished(() => { gates.forEach((gate) => { gate.resolve(library) }) })
    const page = await boot(async (method) => {
      if (method === 'library.get' || method === 'library.personal.ensure') return library
      if (method === 'library.list') return listing([library])
      if (method === 'library.files.list' || method === 'library.entries.list') return listing([])
      if (method === 'library.members.list') return listing([owner, ...removed ? [] : [member], ...others])
      if (method === 'library.memberOptions.employees') return listing([member, ...others].map(row => ({ id: row.subjectId, name: row.name })))
      if (method === 'library.members.save' || method === 'library.members.remove') { writes++; return waiting }
      throw new Error(`Unexpected member mutation method: ${method}`)
    })
    await waitForInitialComposer(page)
    await page.getByRole('button', { name: 'Libraries', exact: true }).click()
    await page.getByRole('navigation', { name: 'Library navigation', exact: true })
      .getByRole('button', { name: library.name, exact: true }).click()
    await page.getByRole('button', { name: 'Members', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Manage members', exact: true })
    const search = dialog.getByRole('searchbox', { name: 'Search members', exact: true })
    const employee = dialog.getByRole('tab', { name: 'Employee', exact: true })
    const department = dialog.getByRole('tab', { name: 'Department', exact: true })
    const invite = dialog.getByRole('button', { name: 'Add members', exact: true })
    const access = dialog.getByRole('button', { name: 'Access: Bob', exact: true })
    const remove = dialog.getByRole('button', { name: 'Remove: Bob', exact: true })
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => access.getAttribute('aria-disabled')).toBe('false')
    await search.focus(); await search.fill('o')
    await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(0, 1, 'backward') })
    await expect.poll(() => access.getAttribute('aria-disabled')).toBe('false')
    const searchNode = await search.elementHandle(), employeeNode = await employee.elementHandle()
    const inviteNode = await invite.elementHandle()
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    for (const action of ['access', 'invite', 'remove'] as const) {
      await dialog.getByRole('button', { name: 'Bob', exact: true }).click()
      const trigger = action === 'access' ? access : action === 'invite' ? invite : remove
      const triggerNode = await trigger.elementHandle()
      for (const outcome of ['failure', 'success'] as const) {
        const gate = Promise.withResolvers<unknown>(); gates.push(gate); waiting = gate.promise
        await trigger.focus()
        await dialog.evaluate(async (node) => {
          await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished))
        })
        const bounds = await Promise.all([dialog.boundingBox(), employee.boundingBox(), invite.boundingBox(), trigger.boundingBox()])
        const styles = await employee.evaluate(node => [getComputedStyle(node).opacity, getComputedStyle(node).color])
        const beforeWrites = writes
        const candidateList = dialog.getByRole('group', { name: 'Choose a member', exact: true })
        await candidateList.evaluate((node) => { node.scrollTop = 70 })
        const scrollTop = await candidateList.evaluate(node => node.scrollTop)
        await trigger.press('Enter')
        if (action === 'access') await page.getByRole('menuitem', { name: 'Can edit', exact: true }).click()
        await expect.poll(() => writes).toBe(beforeWrites + 1)
        if (outcome === 'failure') await page.screenshot({ path: join(screenshots, `member-${action}-${theme}-${width}.png`) })
        expect(await trigger.getAttribute('aria-busy')).toBe('true')
        await trigger.press('Enter')
        if (action !== 'invite') {
          const ring = await trigger.evaluate((node) => {
            const roster = node.closest('ul')?.parentElement
            if (!roster) throw new Error('Missing member roster')
            const box = node.getBoundingClientRect(), clip = roster.getBoundingClientRect(), style = getComputedStyle(node)
            const outset = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset))
            return { left: box.left - outset - clip.left, right: clip.left + roster.clientWidth - box.right - outset }
          })
          expect(ring.left).toBeGreaterThanOrEqual(0)
          expect(ring.right).toBeGreaterThanOrEqual(0)
        }
        for (const neighbor of [invite, access, remove].filter(button => button !== trigger)) {
          expect(await neighbor.getAttribute('aria-busy')).not.toBe('true')
          expect(await neighbor.getAttribute('aria-disabled')).toBe('true')
          await neighbor.dispatchEvent('click')
        }
        expect(await employee.evaluate(node => node instanceof HTMLButtonElement && node.disabled)).toBe(false)
        expect(await employee.evaluate(node => [getComputedStyle(node).opacity, getComputedStyle(node).color])).toEqual(styles)
        await department.dispatchEvent('click'); await employee.dispatchEvent('keydown', { key: 'ArrowRight' })
        expect(await employee.getAttribute('aria-selected')).toBe('true')
        expect(await page.getByRole('menu').count()).toBe(0)
        expect(writes).toBe(beforeWrites + 1)
        expect(await trigger.evaluate((node, original) => node === original && node === document.activeElement, triggerNode)).toBe(true)
        expect(await employee.evaluate((node, original) => node === original, employeeNode)).toBe(true)
        expect(await invite.evaluate((node, original) => node === original, inviteNode)).toBe(true)
        expect(await search.evaluate((node, original) => node === original, searchNode)).toBe(true)
        expect(await search.evaluate(node => node instanceof HTMLInputElement
          ? [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection] : [])).toEqual(['o', 0, 1, 'backward'])
        expect(await candidateList.evaluate(node => node.scrollTop)).toBe(scrollTop)
        expect(await Promise.all([dialog.boundingBox(), employee.boundingBox(), invite.boundingBox(), trigger.boundingBox()]))
          .toEqual(bounds)
        expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
        if (outcome === 'failure') {
          gate.resolve({ fixtureFailure: { code: 'EXTERNAL_SERVICE_ERROR', message: 'Member change unavailable', retryable: true, resources: [] } })
          await dialog.getByRole('alert').waitFor()
          expect(await trigger.getAttribute('aria-busy')).toBe('false')
        } else {
          library = { ...library, version: library.version + 1 }
          if (action === 'remove') removed = true
          if (action === 'access') member = { ...member, role: 'EDITOR' }
          gate.resolve(library)
          await dialog.getByRole('alert').waitFor({ state: 'hidden' })
          await expect.poll(() => invite.getAttribute('aria-disabled')).toBe('true')
        }
      }
      if (action === 'remove') await expect.poll(() => search.evaluate(node => node === document.activeElement)).toBe(true)
      else {
        await expect.poll(() => access.getAttribute('aria-disabled')).toBe('false')
        expect(await trigger.evaluate(node => node === document.activeElement)).toBe(true)
      }
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  },
)

it('retries the selected library folder path and retains destination controls through repeated failures', async () => {
  const now = '2026-11-18T01:00:00Z'
  const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Destination library', scope: 'PERSONAL',
    ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true, version: 1, createdAt: now, updatedAt: now }
  const parent = { id: '22222222-2222-4222-8222-222222222222', libraryId: library.id, parentId: null,
    name: 'Actual parent', kind: 'FOLDER', sha256: null, mediaType: null, sizeBytes: 0, version: 1, createdAt: now, updatedAt: now }
  const nested = { ...parent, id: '33333333-3333-4333-8333-333333333333', parentId: parent.id, name: 'Nested target' }
  const listing = (data: readonly unknown[]) => ({
    data, pageIndex: 1, pageSize: 20, totalCount: data.length, totalPages: data.length ? 1 : 0,
  })
  const failure = { fixtureFailure: { code: 'EXTERNAL_SERVICE_ERROR', message: 'Folder path unavailable', retryable: true, resources: [] } }
  let attempts = 0, lists = 0, waiting: Promise<unknown> | undefined
  const gates: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
  onTestFinished(() => { gates.forEach((gate) => { gate.resolve(parent) }) })
  const page = await boot(async (method, payload) => {
    if (method === 'library.personal.ensure' || method === 'library.get') return library
    if (method === 'library.list') return listing([])
    if (method === 'library.files.list') return listing([])
    if (method === 'library.entries.list') {
      lists++
      const input = payload as { parentId: string | null; query?: string }
      return listing(input.query ? [nested] : input.parentId === nested.id ? [] : [parent])
    }
    if (method === 'library.entries.get') return ++attempts === 1 ? failure : waiting
    throw new Error(`Unexpected destination path method: ${method}`)
  })
  await waitForInitialComposer(page)
  await page.getByRole('button', { name: 'Libraries', exact: true }).click()
  const opener = page.getByRole('button', { name: 'Upload files', exact: true })
  const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
  await mkdir(screenshots, { recursive: true })
  for (const scene of [{ theme: 'light', width: 1440 }, { theme: 'dark', width: 390 }] as const) {
    attempts = 0
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Choose upload destination', exact: true })
    const search = dialog.getByRole('searchbox', { name: 'Search names', exact: true })
    await dialog.getByRole('button', { name: /Actual parent/ }).waitFor()
    await page.emulateMedia({ colorScheme: scene.theme }); await page.setViewportSize({ width: scene.width, height: 900 })
    await search.focus()
    await search.fill(nested.name)
    await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 6, 'backward') })
    const row = dialog.getByRole('button', { name: /Nested target/ })
    await row.click()
    const alert = dialog.getByRole('alert'), retry = dialog.getByRole('button', { name: 'Retry', exact: true })
    await alert.waitFor()
    const searchNode = await search.elementHandle(), rowNode = await row.elementHandle(), alertNode = await alert.elementHandle()
    const retryNode = await retry.elementHandle(), reads = lists
    await dialog.evaluate(async (node) => {
      await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished))
    })
    const geometry = () => Promise.all([dialog.boundingBox(), search.boundingBox(), row.boundingBox(), retry.boundingBox()])
    const selection = () => search.evaluate(node => node instanceof HTMLInputElement
      ? [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection] : [])
    const bounds = await geometry()
    for (const outcome of ['failure', 'success'] as const) {
      const gate = Promise.withResolvers<unknown>(); gates.push(gate); waiting = gate.promise
      await retry.focus(); await retry.press('Enter'); await retry.press('Enter')
      await expect.poll(() => attempts).toBe(outcome === 'failure' ? 2 : 3)
      expect(lists).toBe(reads)
      expect(await retry.getAttribute('aria-busy')).toBe('true')
      expect(await retry.evaluate((node, original) => node === original && node === document.activeElement, retryNode)).toBe(true)
      expect(await alert.evaluate((node, original) => node === original, alertNode)).toBe(true)
      expect(await row.evaluate((node, original) => node === original, rowNode)).toBe(true)
      expect(await search.evaluate((node, original) => node === original, searchNode)).toBe(true)
      expect(await selection()).toEqual([nested.name, 1, 6, 'backward'])
      expect(await geometry()).toEqual(bounds)
      expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      if (outcome === 'failure') {
        await page.screenshot({ path: join(screenshots, `library-path-retry-${scene.theme}-${scene.width}.png`) })
        gate.resolve(failure)
        await expect.poll(() => retry.getAttribute('aria-busy')).toBe('false')
        expect(await geometry()).toEqual(bounds)
        expect(await selection()).toEqual([nested.name, 1, 6, 'backward'])
      } else gate.resolve(parent)
    }
    await dialog.getByRole('button', { name: parent.name, exact: true }).waitFor()
    await dialog.getByRole('button', { name: nested.name, exact: true }).waitFor()
    await expect.poll(() => search.evaluate(node => node === document.activeElement)).toBe(true)
    expect(await search.inputValue()).toBe('')
    expect(await search.evaluate((node, original) => node === original, searchNode)).toBe(true)
    expect(await alert.count()).toBe(0)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect.poll(() => opener.evaluate(node => node === document.activeElement)).toBe(true)
  }
})

async function capture(page: Page, name: string, region: Locator, focused: Locator) {
  const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
  await mkdir(screenshots, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 560 }]) {
      await page.setViewportSize(size)
      if (await focused.evaluate(node => node.tagName !== 'FORM')) await focused.scrollIntoViewIfNeeded()
      expect(await region.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      expect(await focused.evaluate(node => node === globalThis.document.activeElement)).toBe(true)
      await page.screenshot({ path: join(screenshots, `${name}-${theme}-${size.width}.png`), animations: 'disabled' })
    }
  }
}

it.each((['rename', 'delete'] as const).flatMap(kind =>
  ([{ theme: 'light', width: 1440 }, { theme: 'dark', width: 390 }] as const).map(scene => ({ kind, ...scene }))))(
  'keeps library conflict read progress separate from $kind writes ($theme, $width)', async ({ kind, theme, width }) => {
    const now = '2026-11-18T01:00:00Z'
    const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Conflict review files', scope: 'TEAM',
      ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true, version: 1, createdAt: now, updatedAt: now }
    let entry = { id: '22222222-2222-4222-8222-222222222222', libraryId: library.id, parentId: null,
      name: '中文资料.md', kind: 'FILE', sha256: 'a'.repeat(64), mediaType: 'text/markdown', sizeBytes: 12,
      version: 1, createdAt: now, updatedAt: now }
    const listing = (data: readonly unknown[]) => ({ data, pageIndex: 1, pageSize: 20,
      totalCount: data.length, totalPages: data.length ? 1 : 0 })
    const write = Promise.withResolvers<undefined>(), failedRead = Promise.withResolvers<undefined>()
    const recoveredRead = Promise.withResolvers<undefined>(), saved = Promise.withResolvers<undefined>()
    onTestFinished(() => {
      write.resolve(undefined); failedRead.resolve(undefined); recoveredRead.resolve(undefined); saved.resolve(undefined)
    })
    let writes = 0, reads = 0
    const writeMethod = kind === 'rename' ? 'library.entries.update' : 'library.entries.delete'
    const page = await boot(async (method, payload) => {
      if (method === 'library.list') return listing([])
      if (method === 'library.files.list') return listing(writes > 1 && kind === 'delete' ? [] : [{ entry,
        libraryName: library.name, canManage: true, lastAccessedAt: now, sourceKind: 'UPLOAD', sourceSessionId: null }])
      if (method === writeMethod) {
        writes++
        if (writes === 1) {
          await write.promise
          return { fixtureFailure: { code: 'LIBRARY_CONFLICT', message: 'Changed elsewhere', retryable: true, resources: [] } }
        }
        expect(payload).toMatchObject({ version: 3, ...kind === 'rename' ? { name: '保留的草稿.md' } : {} })
        await saved.promise
        entry = { ...entry, name: '保留的草稿.md', version: 4 }
        return kind === 'rename' ? entry : true
      }
      if (method === 'library.get') {
        reads++
        if (reads === 1) {
          await failedRead.promise
          return { fixtureFailure: { code: 'SERVER_ERROR', message: 'Metadata unavailable', retryable: true, resources: [] } }
        }
        await recoveredRead.promise
        return { ...library, version: 3 }
      }
      if (method === 'library.entries.get') return { ...entry, name: '其他人改的名称.md', version: 3 }
      throw new Error(`Unexpected conflict progress method: ${method}`)
    })
    await expect.poll(() => page.getByRole('button', { name: 'Choose workspace', exact: true }).textContent()).toBe('Default workspace')
    await page.locator('[data-composer-input][contenteditable="true"]').waitFor()
    await page.getByRole('button', { name: 'Libraries', exact: true }).click()
    await page.getByRole('button', { name: `More actions · ${entry.name}`, exact: true }).click()
    await page.getByRole('menuitem', { name: kind === 'rename' ? 'Rename' : 'Delete', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: kind === 'rename' ? 'Rename' : 'Delete', exact: true })
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width, height: 900 })
    const input = dialog.getByRole('textbox')
    if (kind === 'rename') {
      await input.fill('保留的草稿.md')
      await input.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 4) })
    }
    const action = dialog.getByRole('button', { name: kind === 'rename' ? 'Save' : 'Delete', exact: true })
    const originalAction = await action.elementHandle(), originalInput = kind === 'rename' ? await input.elementHandle() : null
    await action.press('Enter'); await action.press(' ')
    await expect.poll(() => writes).toBe(1)
    expect(await action.getAttribute('aria-busy')).toBe('true')
    write.resolve(undefined)
    const reread = dialog.getByRole('button', { name: 'Read latest version', exact: true })
    await reread.waitFor()
    const notice = dialog.getByRole('alert'), originalNotice = await notice.elementHandle()
    const originalReread = await reread.elementHandle()
    const bounds = [await action.boundingBox(), await reread.boundingBox()]
    const styles = await action.evaluate(node => [getComputedStyle(node).opacity, getComputedStyle(node).backgroundColor])
    const scroll = await dialog.evaluate(node => [node.scrollTop, node.scrollLeft])
    await reread.press('Enter'); await reread.press(' '); await action.dispatchEvent('click')
    await expect.poll(() => reads).toBe(1)
    expect(await reread.getAttribute('aria-busy')).toBe('true')
    expect(await action.getAttribute('aria-busy')).toBe('false')
    expect(await action.getAttribute('aria-disabled')).toBe('true')
    expect(writes).toBe(1)
    failedRead.resolve(undefined)
    await expect.poll(() => reread.getAttribute('aria-busy')).toBe('false')
    expect(await notice.evaluate((node, previous) => node === previous, originalNotice)).toBe(true)
    expect(await reread.evaluate((node, previous) => node === previous && node === document.activeElement, originalReread)).toBe(true)
    expect([await action.boundingBox(), await reread.boundingBox()]).toEqual(bounds)
    await reread.press('Enter'); await reread.press(' ')
    await expect.poll(() => reads).toBe(2)
    expect(await action.getAttribute('aria-busy')).toBe('false')
    expect(await action.evaluate((node, previous) => node === previous
      && !(node instanceof HTMLButtonElement && node.disabled), originalAction)).toBe(true)
    expect(await action.evaluate(node => [getComputedStyle(node).opacity, getComputedStyle(node).backgroundColor])).toEqual(styles)
    expect([await action.boundingBox(), await reread.boundingBox()]).toEqual(bounds)
    expect(await dialog.evaluate(node => [node.scrollTop, node.scrollLeft])).toEqual(scroll)
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    if (theme === 'dark') await cancel.focus()
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: join(screenshots, `library-conflict-${kind}-${theme}-${width}.png`) })
    recoveredRead.resolve(undefined)
    await reread.waitFor({ state: 'detached' })
    const target = theme === 'dark' ? cancel : kind === 'rename' ? input : action
    await expect.poll(() => target.evaluate(node => node === document.activeElement)).toBe(true)
    if (kind === 'rename') expect(await input.evaluate((node, previous) => node === previous && node instanceof HTMLInputElement
      && node.value === '保留的草稿.md' && node.selectionStart === 1 && node.selectionEnd === 4, originalInput)).toBe(true)
    await action.press('Enter'); await action.press(' ')
    await expect.poll(() => writes).toBe(2)
    saved.resolve(undefined)
    await dialog.waitFor({ state: 'hidden' })
    expect(reads).toBe(2)
    expect(writes).toBe(2)
  },
)

it.each([{ theme: 'light', width: 1440 }, { theme: 'dark', width: 390 }] as const)(
  'keeps library picker rows fixed through long errors and recovery ($theme, $width)', async ({ theme, width }) => {
    const now = '2026-11-18T01:00:00Z'
    const libraryId = '11111111-1111-4111-8111-111111111111'
    const files = Array.from({ length: 20 }, (_, index) => ({
      entry: { id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`, libraryId, parentId: null,
        name: `Review file ${index}.md`, kind: 'FILE', sha256: 'a'.repeat(64), mediaType: 'text/markdown', sizeBytes: 12,
        version: 1, createdAt: now, updatedAt: now },
      libraryName: 'Review references', canManage: true, lastAccessedAt: now, sourceKind: 'UPLOAD', sourceSessionId: null,
    }))
    const failure = Promise.withResolvers<undefined>(), retryFailure = Promise.withResolvers<undefined>()
    const recovery = Promise.withResolvers<undefined>()
    onTestFinished(() => { failure.resolve(undefined); retryFailure.resolve(undefined); recovery.resolve(undefined) })
    let reads = 0
    const page = await boot(async (method) => {
      if (method !== 'library.files.list') throw new Error(`Unexpected picker feedback method: ${method}`)
      const attempt = ++reads
      if (attempt === 2 || attempt === 3) {
        await (attempt === 2 ? failure.promise : retryFailure.promise)
        return { fixtureFailure: { code: attempt === 2 ? 'METHOD_NOT_ALLOWED' : 'SERVER_ERROR',
          message: 'Fixture metadata unavailable', retryable: true, resources: [] } }
      }
      if (attempt === 4) await recovery.promise
      if (attempt > 4) throw new Error('Duplicate picker read')
      return { data: files, pageIndex: 1, pageSize: 20, totalCount: 20, totalPages: 1 }
    }, undefined, async (_home, scaffold) => {
      await seedSession(scaffold,
        await readFile(join(REPO_ROOT, 'snapshots/web/present-after-closing-reply/session.v4.jsonl'), 'utf8'),
        `library-picker-feedback-${theme}`)
    })
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    await page.getByText('REPORT_READY', { exact: true }).waitFor()
    const composer = page.locator('[data-composer-input][contenteditable="true"]')
    await waitForInitialComposer(page)
    await composer.fill('Keep this conversation draft.')
    const originalComposer = await composer.elementHandle()
    await page.getByRole('button', { name: 'Add files or run commands', exact: true }).click()
    await page.getByRole('option', { name: /Choose library files/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Choose library files', exact: true })
    await dialog.getByRole('checkbox', { name: files[0]!.entry.name, exact: true }).check()
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width, height: 900 })
    const search = dialog.getByRole('searchbox', { name: 'Search names', exact: true })
    const table = dialog.getByRole('tabpanel'), row = dialog.getByRole('button', { name: files[0]!.entry.name, exact: true })
    const originalRow = await row.elementHandle(), originalSearch = await search.elementHandle()
    await search.fill('Review')
    await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 4) })
    await expect.poll(() => reads).toBe(2)
    const bounds = [await table.boundingBox(), await search.boundingBox()]
    const scroll = await table.evaluate((node) => { node.scrollTop = 120; return node.scrollTop })
    failure.resolve(undefined)
    const notice = dialog.getByRole('alert'), retry = dialog.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    const originalNotice = await notice.elementHandle(), originalRetry = await retry.elementHandle()
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: join(screenshots, `library-picker-long-error-${theme}-${width}.png`) })
    expect([await table.boundingBox(), await search.boundingBox()]).toEqual(bounds)
    if (width === 390) {
      await notice.focus()
      expect(await notice.evaluate(node => node === document.activeElement && node.scrollHeight > node.clientHeight)).toBe(true)
      await notice.press('End')
      await expect.poll(() => notice.evaluate(node => node.scrollTop > 0)).toBe(true)
    }
    await retry.press('Enter'); await retry.press(' ')
    await expect.poll(() => reads).toBe(3)
    expect(await retry.evaluate((node, original) => node === original && node === document.activeElement, originalRetry)).toBe(true)
    expect(await notice.evaluate((node, original) => node === original, originalNotice)).toBe(true)
    retryFailure.resolve(undefined)
    await expect.poll(() => retry.getAttribute('aria-busy')).toBe('false')
    expect([await table.boundingBox(), await search.boundingBox()]).toEqual(bounds)
    await retry.press('Enter'); await retry.press(' ')
    await expect.poll(() => reads).toBe(4)
    const target = theme === 'dark' ? notice : search
    await target.focus()
    recovery.resolve(undefined)
    await notice.waitFor({ state: 'detached' })
    expect(await search.evaluate((node, original) => node === original && node === document.activeElement
      && node instanceof HTMLInputElement && node.value === 'Review' && node.selectionStart === 1 && node.selectionEnd === 4,
    originalSearch)).toBe(true)
    expect(await row.evaluate((node, original) => node === original, originalRow)).toBe(true)
    expect([await table.boundingBox(), await search.boundingBox()]).toEqual(bounds)
    expect(await table.evaluate(node => node.scrollTop)).toBe(scroll)
    expect(await dialog.getByRole('checkbox', { name: files[0]!.entry.name, exact: true }).isChecked()).toBe(true)
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    if (width === 390) {
      await page.setViewportSize({ width, height: 560 })
      expect(await controlIsUnclipped(search)).toBe(true)
      expect(await controlIsUnclipped(dialog.getByRole('button', { name: 'Cancel', exact: true }))).toBe(true)
      expect(await controlIsUnclipped(dialog.getByRole('button', { name: 'Confirm', exact: true }))).toBe(true)
    }
    await page.screenshot({ path: join(screenshots, `library-picker-recovered-${theme}-${width}.png`) })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await composer.evaluate((node, original) => node === original && node.textContent === 'Keep this conversation draft.',
      originalComposer)).toBe(true)
    expect(reads).toBe(4)
  },
)

it.each(['count', 'bytes'] as const)('keeps library selection %s limits actionable without moving controls or losing focus', async (limit) => {
  const now = '2026-11-13T01:00:00Z'
  const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Selection library', description: 'Limit fixtures',
    scope: 'PERSONAL', ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true,
    version: 1, createdAt: now, updatedAt: now }
  const files = Array.from({ length: limit === 'count' ? 21 : 3 }, (_, index) => ({
    id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`, libraryId: library.id, parentId: null,
    name: `Selection ${index}.md`, kind: 'FILE', sha256: 'a'.repeat(64), mediaType: 'text/markdown',
    sizeBytes: limit === 'count' || index === 2 ? 1 : (index === 0 ? 60 : 40) * 1024 * 1024,
    version: 1, createdAt: now, updatedAt: now,
  }))
  let fileReads = 0
  const page = await boot(async (method, payload) => {
    switch (method) {
      case 'library.list': return { data: [library], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
      case 'library.get': return library
      case 'library.entries.list': {
        fileReads++
        const index = typeof payload === 'object' && payload !== null && 'page' in payload ? Number(payload.page) : 1
        return { data: files.slice((index - 1) * 20, index * 20), pageIndex: index, pageSize: 20,
          totalCount: files.length, totalPages: limit === 'count' ? 2 : 1 }
      }
      default: throw new Error(`Unexpected library selection method: ${method}`)
    }
  }, undefined, async (_home, scaffold) => {
    await seedSession(scaffold, await readFile(join(REPO_ROOT, 'snapshots/web/present-after-closing-reply/session.v4.jsonl'), 'utf8'),
      `library-selection-${limit}`)
  })
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  await page.getByText('REPORT_READY', { exact: true }).waitFor()
  await waitForInitialComposer(page)
  await page.getByRole('button', { name: 'Libraries', exact: true }).waitFor()
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await composer.fill('Keep the selection draft.')
  const composerNode = await composer.elementHandle()
  await page.getByRole('button', { name: 'Add files or run commands', exact: true }).click()
  await page.getByRole('option', { name: /Choose library files/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose library files', exact: true })
  await dialog.getByRole('button', { name: /Selection library Limit fixtures/ }).click()
  const row = (index: number) => dialog.getByRole('button', {
    name: `${files[index]!.name} ${Math.ceil(files[index]!.sizeBytes / 1024)} KB`, exact: true,
  }).locator('..')
  const chosen = files.length - 1
  for (let index = 0; index < chosen; index++) await row(index).getByRole('button', { name: 'Choose', exact: true }).click()
  const search = dialog.getByRole('searchbox')
  await search.fill('Selection')
  const refresh = dialog.getByRole('button', { name: 'Refresh', exact: true })
  await expect.poll(() => refresh.getAttribute('aria-busy')).toBe('false')
  if (limit === 'count') await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  const toggle = row(chosen).getByRole('button', { name: 'Choose', exact: true })
  await toggle.waitFor()
  await page.setViewportSize({ width: 390, height: 560 })
  await search.focus()
  await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 4) })
  const scroller = dialog.locator('[class*="detailModalContent"] > div:last-child')
  await scroller.evaluate((node) => { node.scrollTop = 40 })
  await toggle.focus()
  const scroll = await scroller.evaluate(node => node.scrollTop)
  expect(scroll).toBeGreaterThan(0)
  const searchNode = await search.elementHandle(), toggleNode = await toggle.elementHandle()
  const add = dialog.getByRole('button', { name: `Add ${chosen} files`, exact: true })
  const addNode = await add.elementHandle(), dialogBounds = await dialog.boundingBox(), addBounds = await add.boundingBox()
  await toggle.press('Enter')
  const notice = dialog.getByRole('alert')
  await notice.waitFor()
  expect(await notice.textContent()).toBe(limit === 'count' ? 'Select up to 20 files at a time.' : 'Selected files must total 100 MB or less.')
  expect(await toggle.getAttribute('aria-pressed')).toBe('false')
  expect(await toggle.evaluate((node, original) => node === original && node === document.activeElement, toggleNode)).toBe(true)
  expect(await dialog.boundingBox()).toEqual(dialogBounds)
  expect(await add.boundingBox()).toEqual(addBounds)
  expect(await scroller.evaluate(node => node.scrollTop)).toBe(scroll)
  const noticeNode = await notice.elementHandle(), reads = fileReads
  await toggle.press('Enter')
  expect(fileReads).toBe(reads)
  expect(await notice.evaluate((node, original) => node === original, noticeNode)).toBe(true)
  expect(await scroller.evaluate(node => node.scrollTop)).toBe(scroll)
  await refresh.click()
  await expect.poll(() => refresh.getAttribute('aria-busy')).toBe('false')
  expect(await notice.evaluate((node, original) => node === original, noticeNode)).toBe(true)
  expect(await search.evaluate((node, original) => ({ same: node === original,
    value: node instanceof HTMLInputElement ? node.value : null,
    selection: node instanceof HTMLInputElement ? [node.selectionStart, node.selectionEnd] : null,
  }), searchNode)).toEqual({ same: true, value: 'Selection', selection: [1, 4] })
  expect(await add.evaluate((node, original) => node === original, addNode)).toBe(true)
  await toggle.focus()
  await capture(page, `library-selection-${limit}`, dialog, toggle)
  if (limit === 'count') await dialog.getByRole('button', { name: 'Previous', exact: true }).click()
  await row(0).getByRole('button', { name: 'Selected', exact: true }).click()
  await expect.poll(() => notice.count()).toBe(0)
  if (limit === 'count') await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await row(chosen).getByRole('button', { name: 'Choose', exact: true }).click()
  expect(await row(chosen).getByRole('button', { name: 'Selected', exact: true }).getAttribute('aria-pressed')).toBe('true')
  expect(await add.evaluate((node, original) => node === original, addNode)).toBe(true)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  expect(await composer.evaluate((node, original) => node === original && node.textContent === 'Keep the selection draft.', composerNode)).toBe(true)
})

it.each((['light', 'dark'] as const).flatMap(theme => (['button', 'escape'] as const).map(dismissal => ({ theme, dismissal }))))(
  'retains the connector draft viewport and selection after keeping a long edit ($theme, $dismissal)', async ({ theme, dismissal }) => {
    const page = await boot(async (method) => {
      throw new Error(`Unexpected draft viewport method: ${method}`)
    })
    await page.emulateMedia({ colorScheme: theme })
    await page.getByRole('button', { name: 'Connectors', exact: true }).click()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await page.setViewportSize({ width: theme === 'dark' ? 390 : 1440, height: theme === 'dark' ? 560 : 900 })
    for (let index = 1; index < 8; index++) await dialog.getByRole('button', { name: 'Add variable', exact: true }).click()
    const field = dialog.getByRole('textbox', { name: 'Key 8', exact: true })
    await field.fill('RETAIN_SELECTION')
    await field.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(2, 8) })
    const original = await field.elementHandle()
    const viewport = await field.evaluateHandle((node) => {
      for (let element = node.parentElement; element; element = element.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) return element
      }
      throw new Error('Missing scrollable connector editor')
    })
    const scroll = await viewport.evaluate(node => node.scrollTop)
    const bounds = await field.boundingBox()
    expect(scroll).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    if (dismissal === 'button') await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
    else await page.keyboard.press('Escape')
    expect(await field.evaluate((node, previous) => node === previous && node === document.activeElement, original)).toBe(true)
    expect(await field.evaluate(node => node instanceof HTMLInputElement ? [node.selectionStart, node.selectionEnd] : [])).toEqual([2, 8])
    expect(await viewport.evaluate(node => node.scrollTop)).toBe(scroll)
    expect(await field.boundingBox()).toEqual(bounds)
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: join(screenshots, `connector-draft-${theme}-${dismissal}.png`), animations: 'disabled' })
  },
)

it.each((['prepare', 'inspect', 'submit'] as const).flatMap(stage => [false, true].map(elsewhere => ({ stage, elsewhere }))))(
  'hands off submission focus after $stage completes (elsewhere=$elsewhere)', async ({ stage, elsewhere }) => {
    const response = Promise.withResolvers<undefined>()
    onTestFinished(() => { response.resolve(undefined) })
    const failure = { fixtureFailure: { code: 'SERVER_ERROR', message: 'Fixture submission failure', retryable: true, resources: [] } }
    let inspections = 0
    let submissions = 0
    const page = await boot(async (method) => {
      if (method === 'content.submissions.inspect') {
        inspections++
        if (stage === 'submit') return { status: null }
        if (stage === 'inspect' && inspections === 1) return failure
        await response.promise
        return { status: { status: 'PUBLISHED', reviewNote: '' } }
      }
      if (method === 'content.submissions.submit') {
        submissions++
        await response.promise
        return { status: 'SUBMITTED', reviewNote: '' }
      }
      throw new Error(`Unexpected submission focus method: ${method}`)
    })
    await page.getByRole('button', { name: 'Skills', exact: true }).waitFor()
    await expect.poll(() => page.getByRole('button', { name: 'Choose workspace', exact: true }).textContent()).toBe('Default workspace')
    await page.evaluate((failPreparation) => {
      let preparations = 0
      document.dispatchEvent(new CustomEvent('dsh:company-content-submit', { cancelable: true, detail: {
        name: 'Focus expert', prepare: async () => {
          if (failPreparation && ++preparations === 1) throw new Error('Fixture preparation failure')
          return { resourceKey: 'experts/focus', files: { 'experts/focus/config/SOUL.md': 'ZmlsZQ==' } }
        },
      } }))
    }, stage === 'prepare')
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    if (stage === 'submit') await dialog.getByText('1 files included', { exact: true }).waitFor()
    else await dialog.getByRole('alert').waitFor()
    const primary = dialog.getByRole('button', { name: stage === 'submit' ? 'Submit for publication' : 'Retry', exact: true })
    const original = await primary.elementHandle()
    const close = dialog.getByRole('button', { name: 'Close', exact: true }).last()
    await primary.press('Enter')
    const pending = dialog.getByRole('button', { name: stage === 'submit' ? 'Working…' : 'Retry', exact: true })
    expect(await pending.evaluate((node, previous) => node === previous, original)).toBe(true)
    expect(await pending.evaluate(node => node === globalThis.document.activeElement)).toBe(true)
    expect(await pending.getAttribute('aria-disabled')).toBe('true')
    await page.keyboard.press('Enter')
    if (elsewhere) await dialog.getByRole('button', { name: 'Close', exact: true }).first().focus()
    response.resolve(undefined)
    await dialog.getByRole('status').waitFor()
    const completed = dialog.getByRole('button', { name: 'Submit for publication', exact: true })
    expect(await completed.evaluate(node => node instanceof HTMLButtonElement && node.disabled)).toBe(true)
    const focused = elsewhere ? dialog.getByRole('button', { name: 'Close', exact: true }).first() : close
    await expect.poll(() => focused.evaluate(node => node === globalThis.document.activeElement)).toBe(true)
    expect(submissions).toBe(stage === 'submit' ? 1 : 0)
    expect(inspections).toBe(stage === 'inspect' ? 2 : 1)
    if (!elsewhere && stage === 'submit') await capture(page, 'submission-complete', dialog, focused)
  },
)

it.each(['prepare', 'inspect', 'submit'] as const)('keeps company %s publication focused through waiting and retry', async (stage) => {
  const gates = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  onTestFinished(() => { gates.forEach((gate) => { gate.resolve(undefined) }) })
  const method = stage === 'prepare' ? 'fixture.content.prepare' : `content.submissions.${stage}`
  const failure = { fixtureFailure: { code: 'SERVER_ERROR', message: 'Fixture publication failure', retryable: true, resources: [] } }
  let requests = 0
  const page = await boot(async (requested) => {
    if (requested === method) {
      const attempt = requests++
      if (stage !== 'submit' && attempt === 0) return failure
      const gate = gates[attempt - (stage === 'submit' ? 0 : 1)]
      if (!gate) throw new Error('Unexpected duplicate publication')
      await gate.promise
      return failure
    }
    if (requested === 'content.submissions.inspect') return { status: null }
    throw new Error(`Unexpected publication method: ${requested}`)
  })
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await composer.fill('Retain the conversation draft.')
  await page.evaluate((stage) => {
    const api = globalThis as typeof globalThis & { __controlInvoke(method: string): Promise<unknown> }
    document.dispatchEvent(new CustomEvent('dsh:company-content-submit', { cancelable: true, detail: {
      name: 'Focus publication', prepare: async () => {
        if (stage === 'prepare') {
          const result = await api.__controlInvoke('fixture.content.prepare')
          if (typeof result === 'object' && result !== null && 'fixtureFailure' in result) throw new Error('Fixture content read failure')
        }
        return { resourceKey: 'experts/focus-publication', files: { 'experts/focus-publication/config/SOUL.md': 'ZmlsZQ==' } }
      },
    } }))
  }, stage)
  const dialog = page.getByRole('dialog', { name: 'Submit for publication', exact: true })
  const action = dialog.getByRole('button', { name: stage === 'submit' ? 'Submit for publication' : 'Retry', exact: true })
  await action.waitFor()
  const button = await action.elementHandle()
  let notice = stage === 'submit' ? null : await dialog.getByRole('alert').elementHandle()
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = dialog.locator('button[aria-busy]')
    if (attempt === 1) {
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 560 })
    }
    const bounds = await current.boundingBox()
    await current.press('Enter')
    const expected = attempt + (stage === 'submit' ? 1 : 2)
    await expect.poll(() => requests).toBe(expected)
    expect(await current.boundingBox()).toEqual(bounds)
    expect(await current.evaluate((node, original) => node === original && node === globalThis.document.activeElement, button)).toBe(true)
    expect(await current.getAttribute('aria-disabled')).toBe('true')
    await page.keyboard.press('Enter')
    await page.keyboard.press(' ')
    expect(requests).toBe(expected)
    if (notice) expect(await dialog.getByRole('alert').evaluate((node, original) => node === original, notice)).toBe(true)
    if (stage === 'submit') {
      await dialog.getByRole('button', { name: 'Close', exact: true }).last().dispatchEvent('click')
      await page.keyboard.press('Escape')
      expect(await dialog.isVisible()).toBe(true)
    }
    if (attempt === 1) await capture(page, `company-publication-${stage}`, dialog, current)
    gates[attempt]!.resolve(undefined)
    await expect.poll(() => current.getAttribute('aria-busy')).toBe('false')
    expect(await current.evaluate((node, original) => ({
      retained: node === original, focused: node === globalThis.document.activeElement,
    }), button))
      .toEqual({ retained: true, focused: true })
    notice = await dialog.getByRole('alert').elementHandle()
  }
  expect(await composer.textContent()).toBe('Retain the conversation draft.')
})

it.each(['light', 'dark'] as const)('keeps long publication review readable with reachable actions (%s)', async (theme) => {
  const reviewNote = '请补充参考资料并核对模板中的字段说明，确保每一步均可独立验证。'.repeat(60)
  const name = 'PublicationReview'.repeat(5)
  const page = await boot(async (method) => {
    if (method === 'content.submissions.inspect') return { status: { status: 'REJECTED', reviewNote } }
    throw new Error(`Unexpected long publication method: ${method}`)
  })
  await page.emulateMedia({ colorScheme: theme })
  await page.setViewportSize({ width: 390, height: 560 })
  const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
  await composer.fill('Retain the publication draft.')
  await composer.focus()
  await page.evaluate((name) => {
    document.dispatchEvent(new CustomEvent('dsh:company-content-submit', { cancelable: true, detail: {
      name, prepare: async () => ({ resourceKey: 'experts/review', files: { 'experts/review/config/SOUL.md': 'ZmlsZQ==' } }),
    } }))
  }, name)
  const dialog = page.getByRole('dialog', { name: 'Submit for publication', exact: true })
  const note = dialog.getByText(reviewNote, { exact: true })
  await note.waitFor()
  const title = dialog.getByRole('heading', { name: 'Submit for publication', exact: true })
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  const action = dialog.getByRole('button', { name: 'Submit for publication', exact: true })
  const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ path: join(screenshots, `long-publication-review-${theme}.png`), animations: 'disabled' })
  expect(await controlIsUnclipped(title)).toBe(true)
  expect(await controlIsUnclipped(close.first())).toBe(true)
  expect(await controlIsUnclipped(close.last())).toBe(true)
  expect(await controlIsUnclipped(action)).toBe(true)
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  const scroller = await note.evaluateHandle((node) => {
    for (let element = node.parentElement; element; element = element.parentElement) {
      if (['auto', 'scroll'].includes(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) return element
    }
    throw new Error('Missing scrollable publication review')
  })
  const titleBounds = await title.boundingBox(), closeBounds = await close.last().boundingBox()
  const originalNote = await note.elementHandle()
  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight - node.clientHeight })
  expect(await scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  expect(await title.boundingBox()).toEqual(titleBounds)
  expect(await close.last().boundingBox()).toEqual(closeBounds)
  expect(await controlIsUnclipped(note)).toBe(false)
  await close.last().focus()
  await capture(page, 'publication-review', dialog, close.last())
  expect(await note.evaluate((node, original) => node === original, originalNote)).toBe(true)
  await close.last().press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  expect(await composer.evaluate(node => node === document.activeElement)).toBe(true)
  expect(await composer.textContent()).toBe('Retain the publication draft.')
})

it('returns to the feedback draft and caret after removing a screenshot', async () => {
  const page = await boot(async () => [])
  await page.getByRole('button', { name: 'Control reviewer', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Feedback', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Feedback', exact: true })
  const input = dialog.getByRole('textbox', { name: 'Message', exact: true })
  await input.fill('Retain the feedback draft.')
  const bytes = [...await page.screenshot()]
  await input.evaluate((element, data) => {
    const clipboardData = new DataTransfer()
    for (const name of ['first.png', 'middle.png', 'last.png']) clipboardData.items.add(new File([new Uint8Array(data)], name, { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    if (element instanceof HTMLTextAreaElement) element.setSelectionRange(3, 6)
  }, bytes)
  await dialog.getByRole('img', { name: 'last.png', exact: true }).waitFor()
  for (const name of ['middle.png', 'last.png', 'first.png']) {
    await dialog.getByRole('button', { name: `Remove ${name}`, exact: true }).press('Enter')
    expect(await input.evaluate(node => node === globalThis.document.activeElement)).toBe(true)
    expect(await input.inputValue()).toBe('Retain the feedback draft.')
    expect(await input.evaluate(node => node instanceof HTMLTextAreaElement
      ? [node.selectionStart, node.selectionEnd] : [])).toEqual([3, 6])
    if (name === 'middle.png') await capture(page, 'feedback', dialog, input)
  }
})

it('retains feedback submission focus through a failed request and retry', async () => {
  const surface = 'feedback'
  const gates = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  onTestFinished(() => { gates.forEach((gate) => { gate.resolve(undefined) }) })
  const method = 'support.feedback.submit'
  let writes = 0
  const page = await boot(async (requested) => {
    if (requested === method) {
      const gate = gates[writes++]
      if (writes === 3) return { id: 'focus-receipt' }
      if (!gate) throw new Error('Duplicate submission')
      await gate.promise
      return { fixtureFailure: { code: 'SERVER_ERROR', message: 'Fixture write failure', retryable: true, resources: [] } }
    }
    throw new Error(`Unexpected feedback method: ${requested}`)
  })
  onTestFinished(async ({ task }) => {
    if (task.result?.state !== 'fail') return
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: join(screenshots, `submission-${surface}-failure.png`) })
    await writeFile(join(screenshots, `submission-${surface}-failure.txt`), await page.locator('body').innerText())
  })
  await waitForInitialComposer(page)
  await page.getByRole('button', { name: 'Control reviewer', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Feedback', exact: true }).click()
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Retain my feedback.')
  const region = page.getByRole('dialog').last()
  await region.getByRole('button', { name: 'Submit feedback', exact: true }).waitFor()
  const action = region.locator('button[aria-busy]').last()
  const actionBounds = await action.boundingBox()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(1)
  expect(await action.boundingBox()).toEqual(actionBounds)
  expect(await action.evaluate(node => node === globalThis.globalThis.document.activeElement)).toBe(true)
  await page.keyboard.press('Enter')
  await page.keyboard.press(' ')
  expect(writes).toBe(1)
  gates[0]!.resolve(undefined)
  const notice = await region.getByRole('alert').elementHandle()
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await action.evaluate(node => node === globalThis.globalThis.document.activeElement)).toBe(true)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 560 })
  const retryBounds = await action.boundingBox()
  await action.press('Enter')
  await expect.poll(() => writes).toBe(2)
  expect(await action.boundingBox()).toEqual(retryBounds)
  expect(await action.evaluate(node => node === globalThis.globalThis.document.activeElement)).toBe(true)
  expect(await region.getByRole('alert').evaluate((node, original) => node === original, notice)).toBe(true)
  await page.keyboard.press('Enter')
  await page.keyboard.press(' ')
  expect(writes).toBe(2)
  await capture(page, `submission-${surface}`, region, action)
  gates[1]!.resolve(undefined)
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await action.evaluate(node => node === globalThis.globalThis.document.activeElement)).toBe(true)
  if (surface === 'feedback') {
    expect(await region.getByRole('textbox', { name: 'Message', exact: true }).inputValue()).toBe('Retain my feedback.')
    await action.press('Enter')
    await region.getByText('focus-receipt', { exact: true }).waitFor()
    expect(await region.getByRole('textbox', { name: 'Message', exact: true })
      .evaluate(node => node === globalThis.globalThis.document.activeElement)).toBe(true)
  }
},
)

it.each([
  { surface: 'download', focused: 'error' }, { surface: 'download', focused: 'other' },
  { surface: 'select', focused: 'error' }, { surface: 'select', focused: 'other' },
] as const)('keeps library feedback retry stable and recovers removed error focus ($surface, $focused)', async ({ surface, focused }) => {
  const now = '2026-11-13T01:00:00Z'
  const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Feedback library',
    scope: 'PERSONAL', ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true,
    version: 1, createdAt: now, updatedAt: now }
  const data = Array.from(new TextEncoder().encode(Array.from({ length: 60 }, (_, index) => `Retained reader line ${index}\n\n`).join('')))
  const file = { id: '22222222-2222-4222-8222-222222222222', libraryId: library.id, parentId: null,
    name: 'Retained reader.md', kind: 'FILE', sha256: 'a'.repeat(64), mediaType: 'text/markdown', sizeBytes: data.length,
    version: 1, createdAt: now, updatedAt: now }
  const failed = Promise.withResolvers<undefined>(), succeeded = Promise.withResolvers<undefined>()
  onTestFinished(() => { failed.resolve(undefined); succeeded.resolve(undefined) })
  const methodName = surface === 'download' ? 'library.files.download' : 'library.files.upload.select'
  let attempts = 0
  const page = await boot(async (method) => {
    if (method === methodName) {
      const attempt = ++attempts
      if (attempt === 2) await failed.promise
      if (attempt === 3) { await succeeded.promise; return surface === 'download' ? true : [{
        selectionId: '33333333-3333-4333-8333-333333333333', name: 'Selected template.md', kind: 'FILE' as const, sizeBytes: 12,
      }] }
      return { fixtureFailure: { code: 'EXTERNAL_SERVICE_ERROR', message: 'File operation unavailable', retryable: true, resources: [] } }
    }
    switch (method) {
      case 'library.list': return { data: [library], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
      case 'library.files.list': return { data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 }
      case 'library.personal.ensure':
      case 'library.get': return library
      case 'library.entries.list': return { data: [file], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
      case 'library.files.preview.open': return { transferId: '88888888-8888-4888-8888-888888888888', fileName: file.name, byteLength: data.length, maxBytes: 100000,
        chunkSize: data.length, mediaType: 'text/markdown' }
      case 'library.files.preview.read': return { data, offset: 0, eof: true }
      case 'library.entries.access':
      case 'library.files.preview.close':
      case 'library.files.upload.discard': return true
      default: throw new Error(`Unexpected library feedback method: ${method}`)
    }
  })
  await page.getByRole('button', { name: 'Libraries', exact: true }).click()
  await page.getByRole('button', { name: 'My files', exact: true }).click()
  if (surface === 'download') await page.getByRole('button', { name: `${file.name} ${library.name}`, exact: true }).click()
  else await page.getByRole('button', { name: 'Upload files', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: surface === 'download' ? file.name : 'Upload files', exact: true })
  const action = dialog.getByRole('button', { name: surface === 'download' ? 'Download original' : 'Choose files', exact: true })
  const close = dialog.getByRole('button', { name: 'Close', exact: true }).last()
  if (surface === 'download') await dialog.getByText('Retained reader line 0', { exact: true }).waitFor()
  await action.press('Enter')
  const notice = dialog.getByRole('alert')
  await notice.waitFor()
  const actionNode = await action.elementHandle(), closeNode = await close.elementHandle(), noticeNode = await notice.elementHandle()
  await action.press('Enter'); await action.press(' ')
  await expect.poll(() => attempts).toBe(2)
  expect(await notice.evaluate((node, original) => node === original, noticeNode)).toBe(true)
  expect(await action.evaluate((node, original) => node === original && node === document.activeElement, actionNode)).toBe(true)
  await capture(page, `library-feedback-${surface}-${focused}`, dialog, action)
  const bounds = await action.boundingBox(), closeBounds = await close.boundingBox(), dialogBounds = await dialog.boundingBox()
  failed.resolve(undefined)
  await expect.poll(() => action.getAttribute('aria-busy')).toBe('false')
  expect(await notice.evaluate((node, original) => node === original, noticeNode)).toBe(true)
  expect(await action.boundingBox()).toEqual(bounds)
  expect(await close.boundingBox()).toEqual(closeBounds)
  expect(await dialog.boundingBox()).toEqual(dialogBounds)
  await action.press('Enter'); await action.press(' ')
  await expect.poll(() => attempts).toBe(3)
  const retained = surface === 'download' ? dialog.getByText('Retained reader line 20', { exact: true }) : undefined
  const retainedNode = await retained?.elementHandle()
  const scrollOwner = await (retained ?? action).evaluateHandle((node) => {
    for (let owner = node.parentElement; owner; owner = owner.parentElement) {
      if (['auto', 'scroll'].includes(getComputedStyle(owner).overflowY)) return owner
    }
    throw new Error('Missing library dialog scroll owner')
  })
  if (retained) {
    await retained.scrollIntoViewIfNeeded()
    await retained.evaluate((node) => { const range = document.createRange(); range.selectNodeContents(node)
      const selection = document.getSelection(); selection?.removeAllRanges(); selection?.addRange(range) })
  }
  await (focused === 'error' ? notice : close).focus()
  const scroll = await scrollOwner.evaluate(node => node.scrollTop)
  succeeded.resolve(undefined)
  await notice.waitFor({ state: 'detached' })
  expect(await (focused === 'error' ? action : close).evaluate(node => node === document.activeElement)).toBe(true)
  expect(await action.evaluate((node, original) => node === original, actionNode)).toBe(true)
  expect(await close.evaluate((node, original) => node === original, closeNode)).toBe(true)
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  expect(await scrollOwner.evaluate(node => node.scrollTop)).toBe(scroll)
  if (retained) {
    expect(await action.boundingBox()).toEqual(bounds)
    expect(await close.boundingBox()).toEqual(closeBounds)
    expect(await dialog.boundingBox()).toEqual(dialogBounds)
    expect(await retained.evaluate((node, original) => node === original, retainedNode)).toBe(true)
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('Retained reader line 20')
  } else await dialog.getByText('Selected template.md · 1 KB', { exact: true }).waitFor()
  expect(attempts).toBe(3)
  await close.click()
  await dialog.waitFor({ state: 'detached' })
})

it.each([1440, 390])(
  'scopes blocked-close feedback to the current library write (%s)', async (width) => {
    const first = Promise.withResolvers<undefined>(), retried = Promise.withResolvers<undefined>()
    onTestFinished(() => { first.resolve(undefined); retried.resolve(undefined) })
    const now = '2026-11-13T01:00:00Z'
    const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Close notice library', description: 'Retained library',
      scope: 'PERSONAL', ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true,
      version: 1, createdAt: now, updatedAt: now }
    let writes = 0
    const page = await boot(async (requested) => {
      if (requested === 'library.update') {
        const attempt = ++writes
        if (attempt === 1) {
          await first.promise
          return { fixtureFailure: { code: 'EXTERNAL_SERVICE_ERROR', message: 'Write unavailable', retryable: true, resources: [] } }
        }
        await retried.promise
        return true
      }
      switch (requested) {
        case 'library.list': return { data: [library], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
        default: throw new Error(`Unexpected close-notice request: ${requested}`)
      }
    })
    await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' })
    await page.getByRole('button', { name: 'Libraries', exact: true }).click()
    await page.getByRole('button', { name: 'Edit library', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit library', exact: true })
    await page.setViewportSize({ width, height: width === 390 ? 560 : 900 })
    const field = dialog.getByLabel('Name', { exact: true })
    const text = 'Retained draft value'
    await field.fill(text)
    await field.evaluate((node) => {
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.setSelectionRange(2, 7)
    })
    const fieldNode = await field.elementHandle()
    await dialog.getByRole('button', { name: 'Save', exact: true }).waitFor()
    const save = dialog.locator('button[aria-busy]').last()
    const saveNode = await save.elementHandle()
    await save.press('Enter'); await save.press(' ')
    await expect.poll(() => writes).toBe(1)
    const wait = dialog.getByRole('status').filter({ hasText: 'Wait for the current operation to finish.' })
    expect(await wait.count()).toBe(0)
    await page.keyboard.press('Escape')
    await wait.waitFor()
    const bounds = await save.boundingBox(), dialogBounds = await dialog.boundingBox()
    first.resolve(undefined)
    const notice = dialog.getByRole('alert')
    await notice.waitFor()
    expect(await wait.count()).toBe(0)
    expect(await save.boundingBox()).toEqual(bounds)
    expect(await dialog.boundingBox()).toEqual(dialogBounds)
    const noticeNode = await notice.elementHandle()
    await save.press('Enter'); await save.press(' ')
    await expect.poll(() => writes).toBe(2)
    expect(await wait.count()).toBe(0)
    expect(await notice.evaluate((node, previous) => node === previous, noticeNode)).toBe(true)
    expect(await save.evaluate((node, previous) => node === previous && node === document.activeElement, saveNode)).toBe(true)
    expect(await field.evaluate((node, previous) => node === previous &&
      (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) && node.value === 'Retained draft value'
      && node.selectionStart === 2 && node.selectionEnd === 7, fieldNode)).toBe(true)
    expect(await save.boundingBox()).toEqual(bounds)
    expect(await dialog.boundingBox()).toEqual(dialogBounds)
    await page.keyboard.press('Escape')
    await wait.waitFor()
    expect(await save.evaluate(node => node === document.activeElement)).toBe(true)
    expect(await dialog.getByText('Discard unsaved changes?', { exact: true }).count()).toBe(0)
    expect(writes).toBe(2)
    await mkdir(join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus'), { recursive: true })
    await page.screenshot({ path: join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus', `close-notice-library-${width}.png`) })
    retried.resolve(undefined)
    await dialog.waitFor({ state: 'detached' })
    expect(writes).toBe(2)
  },
)

it.each(['success', 'failure'] as const)('preserves newer library folder feedback across an older refresh (%s)', async (outcome) => {
  const now = '2026-11-13T01:00:00Z'
  const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Folder feedback library', description: 'Retained directory',
    scope: 'PERSONAL', ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true,
    version: 1, createdAt: now, updatedAt: now }
  const parent = { id: '22222222-2222-4222-8222-222222222222', libraryId: library.id, parentId: null,
    name: 'Parent folder', kind: 'FOLDER', sha256: null, mediaType: null, sizeBytes: 0,
    version: 1, createdAt: now, updatedAt: now }
  const nested = { ...parent, id: '33333333-3333-4333-8333-333333333333', parentId: parent.id, name: 'Nested match' }
  const background = Promise.withResolvers<undefined>(), navigation = Promise.withResolvers<undefined>()
  const recovery = Promise.withResolvers<undefined>()
  onTestFinished(() => { background.resolve(undefined); navigation.resolve(undefined); recovery.resolve(undefined) })
  let reads = 0, ancestry = 0
  const page = await boot(async (method, payload) => {
    switch (method) {
      case 'library.list': return { data: [library], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
      case 'library.get': return library
      case 'library.entries.list': {
        const read = ++reads
        if (read === 3) {
          await background.promise
          if (outcome === 'failure') return { fixtureFailure: {
            code: 'LIBRARY_FILE_INVALID', message: 'Older refresh failure', retryable: true, resources: [],
          } }
        }
        if (read === 4) await recovery.promise
        const query = typeof payload === 'object' && payload !== null && 'query' in payload ? payload.query : ''
        return { data: query ? [nested] : [parent], pageIndex: 1, pageSize: 20, totalCount: 1, totalPages: 1 }
      }
      case 'library.entries.get':
        if (++ancestry === 1) {
          await navigation.promise
          return { fixtureFailure: {
            code: 'LIBRARY_ACCESS_DENIED', message: 'Folder access denied', retryable: true, resources: [],
          } }
        }
        return parent
      default: throw new Error(`Unexpected folder feedback method: ${method}`)
    }
  })
  await page.getByRole('button', { name: 'Libraries', exact: true }).click()
  await page.getByRole('button', { name: 'Folder feedback library Retained directory', exact: true }).click()
  const browser = page.getByRole('region', { name: 'Libraries', exact: true }).last()
  const search = browser.getByRole('searchbox', { name: 'Search names', exact: true })
  await search.fill(nested.name)
  const row = browser.getByRole('button', { name: `${nested.name} Folder`, exact: true }), refresh = browser.getByRole('button', { name: 'Refresh', exact: true })
  await row.waitFor()
  await expect.poll(() => refresh.getAttribute('aria-busy')).toBe('false')
  const rowNode = await row.elementHandle(), searchNode = await search.elementHandle()
  await refresh.click()
  await expect.poll(() => reads).toBe(3)
  await row.press('Enter')
  await expect.poll(() => ancestry).toBe(1)
  await row.press(' ')
  navigation.resolve(undefined)
  const notice = browser.getByRole('alert'), retry = browser.getByRole('button', { name: 'Retry', exact: true })
  await notice.waitFor()
  expect(await notice.textContent()).toContain('(LIBRARY_ACCESS_DENIED)')
  expect(ancestry).toBe(1)
  await retry.focus()
  await capture(page, `library-folder-${outcome}-feedback`, browser, retry)
  const noticeNode = await notice.elementHandle(), retryNode = await retry.elementHandle()
  await search.focus()
  await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 4) })
  const bounds = await row.boundingBox(), retryBounds = await retry.boundingBox()
  const scroll = await browser.evaluate((node) => {
    const positions = []
    for (let owner: Element | null = node; owner; owner = owner.parentElement) positions.push([owner.scrollTop, owner.scrollLeft])
    return positions
  })
  background.resolve(undefined)
  await expect.poll(() => refresh.getAttribute('aria-busy')).toBe('false')
  expect(await notice.evaluate((node, original) => node === original && node.textContent?.includes('(LIBRARY_ACCESS_DENIED)'), noticeNode)).toBe(true)
  expect(await retry.evaluate((node, original) => node === original, retryNode)).toBe(true)
  expect(await row.evaluate((node, original) => node === original, rowNode)).toBe(true)
  expect(await search.evaluate((node, original) => node === original && node === document.activeElement &&
    node instanceof HTMLInputElement && node.selectionStart === 1 && node.selectionEnd === 4, searchNode)).toBe(true)
  expect(await row.boundingBox()).toEqual(bounds)
  expect(await retry.boundingBox()).toEqual(retryBounds)
  expect(await browser.evaluate((node) => {
    const positions = []
    for (let owner: Element | null = node; owner; owner = owner.parentElement) positions.push([owner.scrollTop, owner.scrollLeft])
    return positions
  })).toEqual(scroll)
  await retry.press('Enter'); await retry.press(' ')
  await expect.poll(() => reads).toBe(4)
  recovery.resolve(undefined)
  await notice.waitFor({ state: 'detached' })
  expect(await search.evaluate(node => node === document.activeElement)).toBe(true)
  expect(await row.evaluate((node, original) => node === original, rowNode)).toBe(true)
  await row.press('Enter')
  await expect.poll(() => ancestry).toBe(2)
  await expect.poll(() => search.inputValue()).toBe('')
  await browser.getByRole('button', { name: 'Parent folder', exact: true }).waitFor()
})

it.each(['Expert kits', 'Libraries'] as const)(
  'clears expired employee content behind one shared authorization prompt for %s', async (panel) => {
    let authenticated = true, writes = 0
    const authorization = Promise.withResolvers<undefined>()
    onTestFinished(() => { authorization.resolve(undefined) })
    const page = await boot(async (method) => {
      if (method === 'library.list' || method === 'library.files.list') return { data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 }
      if (method === 'auth.ensureDingTalk') {
        writes++
        await authorization.promise
        authenticated = true
        await page.evaluate(() => { dispatchEvent(new CustomEvent('control-product-event', { detail: {
          type: 'session.changed', payload: { authenticated: true, employeeId: 'employee-fixture', displayName: 'Control reviewer' },
        } })) })
        return { authenticated: true }
      }
      throw new Error(`Unexpected expiration prompt method: ${method}`)
    }, async () => ({ authenticated, ...authenticated ? { employeeId: 'employee-fixture', displayName: 'Control reviewer' } : {} }))
    await waitForInitialComposer(page)
    const navigation = page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: panel, exact: true })
    await navigation.click()
    const heading = page.getByRole('heading', { level: 1, name: new RegExp(`^${panel}$`, 'i') })
    await heading.waitFor()
    const originalHeading = await heading.elementHandle()
    await navigation.focus()
    authenticated = false
    const expire = () => page.evaluate(() => {
      dispatchEvent(new CustomEvent('control-product-event', { detail: { type: 'session.changed', payload: { authenticated: false } } }))
      dispatchEvent(new CustomEvent('control-product-event', { detail: { type: 'auth.required' } }))
    })
    await expire()
    const dialog = page.getByRole('dialog', { name: 'Sign in to DeepSeek Harness', exact: true })
    await dialog.waitFor()
    const originalDialog = await dialog.elementHandle()
    const action = dialog.getByRole('button', { name: 'Sign in with DingTalk', exact: true })
    await action.focus()
    const originalAction = await action.elementHandle(), bounds = await action.boundingBox()
    await expire()
    expect(await dialog.count()).toBe(1)
    expect(await dialog.evaluate((node, previous) => node === previous, originalDialog)).toBe(true)
    expect(await action.evaluate((node, previous) => node === previous && node === document.activeElement, originalAction)).toBe(true)
    expect(await action.boundingBox()).toEqual(bounds)
    expect(writes).toBe(0)
    await capture(page, `employee-expiration-${panel.toLowerCase().replaceAll(' ', '-')}`, dialog, action)
    await page.setViewportSize({ width: 1440, height: 900 })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await expire()
    expect(await dialog.count()).toBe(0)
    expect(await originalHeading!.evaluate(node => node.isConnected)).toBe(false)
    expect(await heading.count()).toBe(0)
    const employee = page.getByRole('button', { name: 'Not signed in', exact: true })
    await employee.click()
    await page.getByRole('menuitem', { name: 'Sign in with DingTalk', exact: true }).click()
    const waiting = dialog.getByRole('button', { name: 'Waiting for DingTalk…', exact: true })
    await waiting.waitFor()
    await waiting.press('Enter')
    await page.keyboard.press(' ')
    expect(writes).toBe(1)
    authorization.resolve(undefined)
    await dialog.waitFor({ state: 'hidden' })
    await expect.poll(() => heading.evaluate((node, previous) => node !== previous, originalHeading)).toBe(true)
    expect(await page.getByRole('alert').count()).toBe(0)
    authenticated = false
    await expire()
    await dialog.waitFor()
    expect(await dialog.count()).toBe(1)
    expect(writes).toBe(1)
  },
)


it.each([{ theme: 'light', width: 1440 }, { theme: 'dark', width: 390 }] as const)(
  'keeps member read errors keyboard-readable through retry and recovery ($theme, $width)', async ({ theme, width }) => {
    const now = '2026-11-18T01:00:00Z'
    const library = { id: '11111111-1111-4111-8111-111111111111', name: 'Member error library', scope: 'TEAM',
      ownerId: 'employee-fixture', companyId: 'company', role: 'OWNER', canManage: true, version: 1, createdAt: now, updatedAt: now }
    const owner = { subjectType: 'EMPLOYEE', subjectId: library.ownerId, name: 'Control reviewer', role: 'OWNER' }
    const members = Array.from({ length: 12 }, (_, index) => ({ ...owner, subjectId: `reviewer-${index}`, name: `Other reviewer ${index}`, role: 'VIEWER' }))
    const listing = (data: readonly unknown[]) => ({ data, pageIndex: 1, pageSize: 20, totalCount: data.length, totalPages: 1 })
    const response = Promise.withResolvers<undefined>()
    onTestFinished(() => { response.resolve(undefined) })
    let reads = 0, fail = false, recovering = false
    const failure = { fixtureFailure: { code: 'METHOD_NOT_ALLOWED', message: 'Private diagnostic', retryable: true, resources: [] } }
    const page = await boot(async (method) => {
      if (method === 'library.get' || method === 'library.personal.ensure') return library
      if (method === 'library.list') return listing([library])
      if (method === 'library.files.list' || method === 'library.entries.list') return listing([])
      if (method === 'library.members.list') {
        reads++
        if (recovering) await response.promise
        if (fail) return failure
        return listing([owner, ...members])
      }
      if (method === 'library.memberOptions.employees') return listing(members.map(row => ({ id: row.subjectId, name: row.name })))
      throw new Error(`Unexpected member feedback method: ${method}`)
    }, undefined, async (_home, scaffold) => {
      await seedSession(scaffold, await readFile(join(REPO_ROOT,
        'snapshots/web/present-after-closing-reply/session.v4.jsonl'), 'utf8'), `member-feedback-${theme}`)
    })
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    await page.getByText('REPORT_READY', { exact: true }).waitFor()
    await waitForInitialComposer(page)
    await page.getByRole('button', { name: 'Libraries', exact: true }).click()
    await page.getByRole('navigation', { name: 'Library navigation', exact: true })
      .getByRole('button', { name: library.name, exact: true }).click()
    await page.getByRole('button', { name: 'Members', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Manage members', exact: true })
    const search = dialog.getByRole('searchbox', { name: 'Search members', exact: true })
    const candidate = dialog.getByRole('button', { name: members[0]!.name, exact: true })
    await expect.poll(() => candidate.getAttribute('aria-disabled')).toBe('false')
    await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width, height: 900 })
    await dialog.evaluate(async (node) => {
      await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished))
    })
    const searchNode = await search.elementHandle(), candidateNode = await candidate.elementHandle()
    const list = dialog.getByRole('group', { name: 'Choose a member', exact: true })
    await list.evaluate((node) => { node.scrollTop = 80 })
    const scroll = await list.evaluate(node => node.scrollTop)
    const bounds = await Promise.all([dialog.boundingBox(), search.boundingBox(), list.boundingBox()])
    fail = true
    await search.fill('Other')
    await search.evaluate((node) => { if (node instanceof HTMLInputElement) node.setSelectionRange(1, 4, 'backward') })
    const alert = dialog.getByRole('alert'), retry = dialog.getByRole('button', { name: 'Retry', exact: true })
    await alert.waitFor()
    const screenshots = join(REPO_ROOT, '.artifacts/deepseek-harness-control-focus')
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: join(screenshots, `member-read-error-${theme}-${width}.png`) })
    expect(await Promise.all([dialog.boundingBox(), search.boundingBox(), list.boundingBox()])).toEqual(bounds)
    await retry.focus()
    await page.keyboard.press('Shift+Tab')
    expect(await alert.evaluate(node => node === document.activeElement)).toBe(true)
    if (width === 390) {
      expect(await alert.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true)
      await page.keyboard.press('End')
      await expect.poll(() => alert.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(1)
    }
    expect(await alert.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    const alertNode = await alert.elementHandle(), retryNode = await retry.elementHandle()
    await retry.press('Enter')
    await expect.poll(() => reads).toBe(3)
    await expect.poll(() => retry.getAttribute('aria-disabled')).toBe('false')
    expect(await alert.evaluate((node, previous) => node === previous, alertNode)).toBe(true)
    expect(await retry.evaluate((node, previous) => node === previous && node === document.activeElement, retryNode)).toBe(true)
    fail = false; recovering = true
    await retry.press('Enter')
    await expect.poll(() => reads).toBe(4)
    await retry.press('Enter')
    expect(reads).toBe(4)
    await alert.focus()
    const pendingBounds = await Promise.all([dialog.boundingBox(), search.boundingBox(), list.boundingBox()])
    const viewport = dialog.locator('[class*="detailModalContent"] > div:last-child')
    const viewportScroll = await viewport.evaluate(node => node.scrollTop)
    response.resolve(undefined)
    await alert.waitFor({ state: 'detached' })
    await expect.poll(() => search.evaluate(node => node === document.activeElement)).toBe(true)
    expect(await search.evaluate((node, previous) => node === previous && node instanceof HTMLInputElement
      && node.value === 'Other' && node.selectionStart === 1 && node.selectionEnd === 4 && node.selectionDirection === 'backward', searchNode)).toBe(true)
    expect(await candidate.evaluate((node, previous) => node === previous, candidateNode)).toBe(true)
    expect(await list.evaluate(node => node.scrollTop)).toBe(scroll)
    expect(await Promise.all([dialog.boundingBox(), search.boundingBox(), list.boundingBox()])).toEqual(pendingBounds)
    expect(await viewport.evaluate(node => node.scrollTop)).toBe(viewportScroll)
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    await page.screenshot({ path: join(screenshots, `member-read-recovered-${theme}-${width}.png`) })
    if (width === 390) {
      await page.setViewportSize({ width, height: 560 })
      fail = true
      await search.fill('Other reviewer')
      await alert.waitFor()
      await expect.poll(() => retry.getAttribute('aria-disabled')).toBe('false')
      await retry.focus()
      await page.keyboard.press('Shift+Tab')
      expect(await alert.evaluate(node => node === document.activeElement)).toBe(true)
      await page.keyboard.press('End')
      await expect.poll(() => alert.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThanOrEqual(1)
      // Native scroll offsets round fractional dialog bounds to CSS pixels.
      expect(await alert.evaluate((node) => {
        const viewport = node.closest('[class*="detailModalContent"]')?.lastElementChild
        if (!viewport) throw new Error('Missing member dialog scrollport')
        const bounds = node.getBoundingClientRect(), clip = viewport.getBoundingClientRect()
        return bounds.top >= clip.top - 1 && bounds.bottom <= clip.bottom + 1
          && bounds.left >= clip.left && bounds.right <= clip.right
      })).toBe(true)
      expect(await controlIsUnclipped(retry)).toBe(true)
      expect(await controlIsUnclipped(dialog.getByRole('button', { name: 'Close', exact: true }).last())).toBe(true)
      expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await page.screenshot({ path: join(screenshots, 'member-read-error-dark-short.png') })
    }
  },
)
