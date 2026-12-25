import { app, dialog, Menu, MenuItem, shell, type MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

/** 一键发布成功后更新，只保留当前版本，无需登录即可下载。 */
const downloads = 'http://www.instudio.me:6206/traefik/gitea/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/'
const latestSchema = z.object({ version: z.string().max(100).regex(/^\d+\.\d+\.\d+-[a-z]+(?:\.\d+)+$/u) })

/** 官方“检查更新…”菜单在各语言下的名称，测试会与官方文案核对。 */
const menuLabels = new Set(['Check for Updates…', '检查更新…', 'アップデートを確認…', 'Buscar actualizaciones...',
  'Vérifiez les mises à jour…', 'Nach Updates suchen…', 'Проверить наличие обновлений…', 'Verifique se há atualizações…'])

function installerSuffix(): string | undefined {
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'mac-arm64-unsigned.dmg'
  if (process.platform === 'win32' && process.arch === 'x64') return 'win-x64-unsigned.exe'
  return undefined
}

/** 带原生更新源的签名包沿用官方更新。 */
export function supportsEnterpriseUpdates(): boolean {
  return app.isPackaged && installerSuffix() !== undefined && !existsSync(join(process.resourcesPath, 'app-update.yml'))
}

/** 让官方“检查更新…”菜单使用公司更新；Windows 菜单在点击时才生成，因此在构建菜单处替换。 */
export function replaceUpdateMenu(check: () => void): void {
  const build = Menu.buildFromTemplate.bind(Menu)
  const replace = (item: MenuItemConstructorOptions): MenuItemConstructorOptions => {
    if (item.label !== undefined && menuLabels.has(item.label)) return { ...item, click: check }
    return Array.isArray(item.submenu) ? { ...item, submenu: item.submenu.map(replace) } : item
  }
  Menu.buildFromTemplate = template => build(template.map(item =>
    item instanceof MenuItem ? item : replace(item as MenuItemConstructorOptions)))
}

/** Release versions differ only in numbers and the ordered alpha/beta/rc channel. */
function isNewer(version: string, current: string): boolean {
  return version.localeCompare(current, 'en', { numeric: true }) > 0
}

async function loadLatestVersion(): Promise<string> {
  const response = await fetch(`${downloads}latest.json`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`Latest desktop version is unavailable (${response.status})`)
  return latestSchema.parse(await response.json()).version
}

export function createUpdates(closed: () => boolean) {
  const current = app.getVersion()
  let notified = current
  let busy = false
  async function check(manual: boolean): Promise<void> {
    if (busy || closed() || !supportsEnterpriseUpdates()) return
    busy = true
    try {
      const version = await loadLatestVersion()
      if (closed()) return
      if (!isNewer(version, current)) {
        if (manual) await dialog.showMessageBox({ message: '已是最新版本', detail: `当前版本 ${current}` })
        return
      }
      if (!manual && !isNewer(version, notified)) return
      const { response } = await dialog.showMessageBox({ type: 'info', message: `DPH 企业版有新版本（${version}）`,
        detail: `当前版本 ${current}。下载完成后保存工作，退出旧版再安装。`, buttons: ['下载新版本', '稍后'], cancelId: 1 })
      if (response === 0 && !closed()) await shell.openExternal(`${downloads}deepseek-harness-${version}-${installerSuffix()}`)
      notified = version
    } catch {
      if (manual && !closed()) await dialog.showMessageBox({ message: '检查更新失败，请确认已连接公司网络。' }).catch(() => undefined)
    } finally { busy = false }
  }
  return { manual: () => check(true), offer: () => { void check(false) } }
}
