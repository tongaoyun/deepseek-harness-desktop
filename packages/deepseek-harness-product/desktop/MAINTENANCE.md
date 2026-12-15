# 企业 Mac 内测维护

在仓库根目录执行。维护分支为 maintenance/dph-rc2。合并上游后核对 assembly.json、钉钉会话、个人 Key 直连、模型配置、专家套件、资料库员工隔离、应用菜单和退出清理。

1. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs bump` 递增构建号。测试通过后提交，记录源码提交号。
2. 运行 `DSH_DESKTOP_ASSEMBLY_MANIFEST="$PWD/packages/deepseek-harness-product/desktop/assembly.json" pnpm run package:desktop:mac:arm64:unsigned`。
3. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs` 校验镜像并生成安装说明和摘要。隔离启动测试通过后，用输出的标签指向构建提交，上传 DMG 和两个文本文件。
4. 用 `git ls-remote origin refs/tags/internal-mac-<构建号>` 核对提交号（执行前替换整个占位符）。下载附件并核对完整 SHA-256 后开放下载，再更新项目 Nacos 的 deepseek-harness.desktop.mac-arm64-build。支持手动检查的旧版本应打开对应发布页。

## 上游升级复查

- `apps/desktop/extension.d.ts` 和 `apps/desktop/src/main.ts` 保留可选的 updateMenu，普通桌面构建无需企业菜单。
- 本目录 `src/index.ts` 在启动时复用登录配置检查更新，`src/updates.ts` 负责构建号和发布页。设备心跳独立于模型权限。员工密钥的停用和轮换见[撤权流程](../../../apps/product-desktop/README.md)。
- 运行 `pnpm exec vitest run packages/deepseek-harness-product/desktop/tests/extension.spec.ts apps/desktop/tests/main-startup.spec.ts`，确认启动、手动更新和无权限轮询的行为。
- 镜像验收完成后保留 DMG、安装说明和校验文件。清理解包目录后，重新执行发布校验需要先恢复同次构建的应用副本。
