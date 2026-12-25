import { app, dialog, shell } from 'electron'
import { z } from 'zod'

/** 一键发布成功后更新，只保留当前版本，无需登录即可下载。 */
const downloads = 'http://www.instudio.me:6206/traefik/gitea/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/'
const latestSchema = z.object({ version: z.string().max(100).regex(/^\d+\.\d+\.\d+-[a-z]+(?:\.\d+)+$/u) })

export function supportsEnterpriseUpdates() {
  return process.platform === 'darwin' && process.arch === 'arm64' && app.isPackaged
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
      if (response === 0 && !closed()) await shell.openExternal(`${downloads}deepseek-harness-${version}-mac-arm64-unsigned.dmg`)
      notified = version
    } catch {
      if (manual && !closed()) await dialog.showMessageBox({ message: '检查更新失败，请确认已连接公司网络。' }).catch(() => undefined)
    } finally { busy = false }
  }
  return { manual: () => check(true), offer: () => { void check(false) } }
}
