/** Starts the application extension selected by this build before the official shell. */
import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

interface DesktopExtension {
  start(profile: { directory: string; installAnchor: string }): Promise<void>
}

/** Read the build's selection; the shell itself reports an application without a manifest. */
function packagedExtension(): unknown {
  const path = join(app.getAppPath(), 'package.json')
  if (!existsSync(path)) return undefined
  return (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>).dshDesktopExtension
}

/**
 * Run the extension's `start` export and wait for it; builds without an extension start immediately.
 * @param runtime - dsh runtime directory that installs the extension.
 * @param profile - Desktop profile directory loaded by the Host.
 */
export async function startDesktopExtension(runtime: string, profile: string): Promise<void> {
  const configured = app.isPackaged ? packagedExtension() : process.env.DSH_DESKTOP_EXTENSION
  if (typeof configured !== 'string') return
  const entry = createRequire(join(runtime, 'package.json')).resolve(configured)
  const extension = await import(pathToFileURL(entry).href) as DesktopExtension
  await extension.start({ directory: profile, installAnchor: join(runtime, 'node_modules', '@deepseek-ai', 'dsh', 'package.json') })
}
