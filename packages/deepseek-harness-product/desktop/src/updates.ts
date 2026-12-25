import { app, dialog, shell } from 'electron'
import { z } from 'zod'

const gitea = 'http://www.instudio.me:6206/traefik/gitea'
/** 一键发布成功后更新，无需登录即可读取。 */
const latestUrl = `${gitea}/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/latest.json`
const latestSchema = z.object({ version: z.string().max(100).regex(/^\d+\.\d+\.\d+-[a-z]+(?:\.\d+)+$/u) })

export function supportsEnterpriseUpdates() {
  return process.platform === 'darwin' && process.arch === 'arm64' && app.isPackaged
}

/** Release versions differ only in numbers and the ordered alpha/beta/rc channel. */
function isNewer(version: string, current: string): boolean {
  return version.localeCompare(current, 'en', { numeric: true }) > 0
}

async function loadLatestVersion(): Promise<string> {
  const response = await fetch(latestUrl, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) })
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
        detail: `当前版本 ${current}。请下载并校验安装包。`, buttons: ['查看此版本', '稍后'], cancelId: 1 })
      if (response === 0 && !closed()) await shell.openExternal(`${gitea}/instudio/deepseek-harness-desktop/releases/tag/v${version}`)
      notified = version
    } catch {
      if (manual && !closed()) await dialog.showMessageBox({ message: '检查更新失败，请确认已连接公司网络。' }).catch(() => undefined)
    } finally { busy = false }
  }
  return { manual: () => check(true), offer: () => { void check(false) } }
}
