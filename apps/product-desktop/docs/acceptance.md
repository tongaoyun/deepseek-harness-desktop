# 产品桌面验收

本页面向产品桌面的开发和交付维护者。按改动选择检查；精确源码的 Gitea main CI 成功后才能进入两平台打包。发布与恢复见[交付说明](delivery.md)。以下命令均在仓库根目录执行。

## 本地回归

```sh
node --test apps/product-desktop/tests/github-delivery.test.mjs apps/product-desktop/tests/desktop-release.test.mjs apps/product-desktop/tests/product-updates.test.mjs apps/product-desktop/tests/acceptance-process.test.mjs apps/product-desktop/tests/ui-acceptance.test.mjs
pnpm exec vitest run scripts/upstream-boundaries.spec.ts scripts/deepseek-harness-electron-workflows.spec.ts
pnpm exec vitest run apps/product-desktop/tests/close-electron.spec.ts apps/product-desktop/tests/office-fixture.spec.ts
pnpm run verify:upstream
```

交付检查覆盖发布、更新、安装验收及上游补丁。专家和专家团的装配与模型输入使用 Loader/profile 和无密钥 Session 回归验证。[运行时](../../../packages/deepseek-harness-product/runtime/README.md) · [产品 UI](../../../packages/extensions/ui-deepseek-harness-product/README.md)

## 本地 Electron 验收

在已构建桌面运行时的 macOS 上，从仓库根目录运行：

```sh
DSH_DESKTOP_SMOKE=1 pnpm exec vitest run --config vitest.web.config.ts apps/web/tests/deepseek-harness-desktop.e2e.ts
```

通用 `test:e2e` 不收集此文件。不设置 `DSH_INSTALLED_EXECUTABLE` 时，应执行官方版启动、企业版启动、更新检查与反馈提交三个场景。测试使用隔离配置和本地模拟服务，不替代真实扫码或安装包验收。

## 安装后界面

需要目标平台的原生 runner 及完整安装包。将 `PACKAGE_VERSION` 设为包的完整版本，`PACKAGE_SIGNING` 设为 `unsigned`、`internal` 或 `signed`，选择匹配的 `--target`。例如 macOS ARM64：

```sh
pnpm --dir apps/product-desktop run test:installed --target mac-arm64 --installer /absolute/path/to/installer.dmg
```

不传 `--installer` 时使用本次打包产物。Windows 使用 `win-x64` 和 EXE；Mac Apple 芯片使用 `mac-arm64`。不要在 Windows 上与同产品的其他安装操作并行。

验收将 EXE 安装或 DMG 应用复制到私有目录，运行打包 ASAR、内置 Host、产品扩展，结束后卸载或删除副本。仅临时副本的服务地址指向本地 fixture，身份与模型使用无密钥模拟，不覆盖员工数据。独立桌面场景 `apps/web/tests/deepseek-harness-desktop.e2e.ts` 验证官方与产品组合启动、扩展导航、资料库、对话及重启恢复。资料上传、原生附件选择和目录交互由 Web 场景覆盖。安装后验收聚焦包内模块、扩展导航、真实对话、设备与反馈版本，以及原生 A→B 更新中的进程退出和状态保留；不重复完整资料操作场景。

产品验收通过本地 `/api/v1/bootstrap` 下发模拟公司模型及独立凭据，不设置原生 DeepSeek 密钥或地址；A→B 重启也重新走产品启动准备。真实对话须确认持久化默认为 `product-deepseek`、精确模型 ID 与 Messages 请求凭据一致，且请求不含员工令牌。官方桌面 smoke 独立使用原生 API-key 路由。

安装后界面验收命令有十八分钟总期限。超时或取消终止当前命令进程树，等待关闭后才卸载；清理失败也使验收失败。Electron 正常关闭最多等待十秒，卡住后终止所属进程树并失败。Windows 仅回收私有安装目录内的孤儿可执行进程，不按应用名处理其他安装。重启前等待官方 Agent 运行标记消失，不能只看回复或按钮。

截图和 JSON 报告在失败时也上传，缺失报告、必测场景跳过或失败均阻止发布。失败诊断包含启动、重启、进程退出和清理阶段，不包含凭据、命令参数或员工内容。macOS Office 打包卡住时的调用栈采样不改变转换期限或结果。

## 原生 A→B 更新

`internal` 验收从完整安装包制作两个隔离、递增版本。Mac 先验证未修改安装副本的固定签名，再在两个资格副本中写入本地服务、版本及启动配置，并重签根资源，使用同一固定证书及 Squirrel.Mac；Windows 使用生产 NSIS 目录安装器。保留依赖、解包二进制、运行时清单及 ASAR 完整性，原安装包不变。

安装 A，通过 DSH 桌面更新功能下载 B，确认实际收到安装包请求，再取消重启并继续使用 A，重新打开确认后重启安装 B。有活动任务时，显式确认按钮为“停止任务并更新”；空闲时为“安装并重启”。验收只接受这两类 shell 确认，记录实际按钮，关闭弹层始终取消。检查版本、Session 与草稿保留，以及旧 Host 及应用子进程退出。Mac 更新测试有八分钟执行、一分钟清理及十分钟父进程期限。

结果写入 `.artifacts/native-macos-update-*.json` 或 `.artifacts/native-windows-update-*.json`。正式 `signed` 分发仍须分别完成 Windows 和 Mac ARM64 的签名、公证及 A→B 升级，不能以模拟结果替代。

内部包保留真实镜像 Provider，资格副本仅将软件包、GitHub HTTPS API 和清单请求映射到隔离服务；报告必须确认平台 API 清单请求及镜像下载。映射在 `ready` 事件中注册，ESM 入口不能等待该事件再导入主模块。另用同一启动配置的真实 Electron 验证主模块启动、API 清单解析、不可达和超时回退、权限与完整性失败停止、取消及不含凭据的 Range 请求：`node apps/product-desktop/scripts/qualify-package-mirror.mjs`。

## 证据限制

模拟服务验证组合、界面、请求及恢复；安装器和更新器保持真实。它不证明真实钉钉权限、第二员工隔离、模型推理效果或首次下载的系统放行。

Mac 无密钥界面测试在一次性配置目录中使用 Chromium 测试钥匙串，窗口不接收系统键盘焦点。这不验证系统钥匙串保护或授权弹窗；正式启动仍使用操作系统加密存储。固定自签不解决 Gatekeeper，Windows 未签名包仍可能提示未知发布者。
