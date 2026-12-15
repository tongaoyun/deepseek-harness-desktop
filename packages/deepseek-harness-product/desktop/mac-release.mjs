import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const source = new URL('./src/updates.ts', import.meta.url)
const text = readFileSync(source, 'utf8')
const build = Number(text.match(/^export const currentBuild = (\d+)$/m)?.[1])
if (!Number.isSafeInteger(build)) throw Error('Missing build')
if (process.argv[2] === 'bump') {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()).replaceAll('-', '')
  const next = Math.max(Number(today + '01'), build + 1)
  writeFileSync(source, text.replace('currentBuild = ' + build, 'currentBuild = ' + next))
  console.log(next)
} else {
  const cwd = fileURLToPath(new URL('../../../apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/', import.meta.url))
  const files = readdirSync(cwd).filter(name => name.endsWith('-mac-arm64-unsigned.dmg'))
  if (files.length !== 1) throw Error('Expected one DMG')
  const [name] = files
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, encoding: 'utf8' })
  run('hdiutil', ['verify', name])
  const mount = mkdtempSync(join(tmpdir(), 'dph-verify-'))
  let attached = false
  try {
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, name])
    attached = true
    const app = join(mount, 'DeepSeek Harness.app')
    run('codesign', ['--verify', '--deep', '--strict', app])
    const asar = readFileSync(join(app, 'Contents/Resources/app.asar'))
    if (!asar.includes(String(build))) throw Error('DMG build mismatch')
    const changes = run('rsync', ['-rclni', '--delete', '--exclude=.DS_Store', 'mac-arm64/DeepSeek Harness.app/', app + '/'])
    if (changes.trim()) throw Error('DMG contents differ from the packaged application')
  } finally {
    if (attached) run('hdiutil', ['detach', mount])
    rmdirSync(mount)
  }
  const sum = run('shasum', ['-a', '256', name])
  writeFileSync(cwd + 'SHA256SUMS.txt', sum)
  console.log(run('shasum', ['-a', '256', '-c', 'SHA256SUMS.txt']))
  writeFileSync(cwd + 'DPH-Mac-Install.txt', [
    'DPH 企业版 Apple 芯片 Mac 内测 internal-mac-' + build,
    '下载 ' + name + ' 和 SHA256SUMS.txt，保留文件名。',
    '在下载目录运行 shasum -a 256 -c SHA256SUMS.txt，核对发布人提供的摘要。校验失败请停止。',
    '保存工作，退出旧版，打开镜像，将应用替换到原安装位置。登录钉钉后在应用菜单核对构建号。',
    '本包采用本地签名，未经 Apple 公证。遇到安全警告请联系公司 IT，请勿关闭系统保护。',
    sum,
  ].join('\n'))
  console.log('internal-mac-' + build, sum)
}
