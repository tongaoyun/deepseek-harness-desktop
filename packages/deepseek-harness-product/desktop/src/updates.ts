import { app, dialog, shell } from 'electron'

export const currentBuild = 2026122301

export function supportsEnterpriseUpdates() {
  return process.platform === 'darwin' && process.arch === 'arm64' && app.isPackaged
}

export function createUpdates(closed: () => boolean, latest: () => Promise<number | undefined>) {
  let notifiedBuild = currentBuild
  let busy = false
  async function check(manual: boolean, build?: number): Promise<void> {
    if (busy || closed() || !supportsEnterpriseUpdates()) return
    busy = true
    try {
      if (manual) build = await latest()
      if (closed()) return
      if (!build || build <= currentBuild) {
        if (manual) await dialog.showMessageBox({ message: build ? '已是最新版本' : '暂未公布版本信息', detail: `当前构建 ${currentBuild}` })
        return
      }
      if (!manual && build <= notifiedBuild) return
      const { response } = await dialog.showMessageBox({ type: 'info', message: `DPH 企业版有新版本（${build}）`,
        detail: `当前构建 ${currentBuild}。请下载并校验安装包。`, buttons: ['查看此版本', '稍后'], cancelId: 1 })
      if (response === 0 && !closed()) await shell.openExternal(`http://www.instudio.me:6206/traefik/gitea/instudio/deepseek-harness-desktop/releases/tag/internal-mac-${build}`)
      notifiedBuild = build
    } catch {
      if (manual && !closed()) await dialog.showMessageBox({ message: '检查更新失败，请确认已登录并连接公司网络。' }).catch(() => undefined)
    } finally { busy = false }
  }
  return { manual: () => check(true), offer: (build?: number) => { void check(false, build) } }
}
