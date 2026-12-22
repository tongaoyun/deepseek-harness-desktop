# 验收

命令均在仓库根目录执行。

## 本地检查

```sh
pnpm run verify:product
node --test apps/product-desktop/tests/*.test.mjs
pnpm exec vitest run apps/product-desktop/tests
```

## 桌面界面

需要已构建的 macOS 桌面运行时：

```sh
DSH_DESKTOP_SMOKE=1 pnpm exec vitest run --config vitest.web.config.ts apps/web/tests/deepseek-harness-desktop.e2e.ts
```

覆盖官方版启动、企业版启动、更新检查和反馈提交。测试使用隔离目录和本地模拟服务。

## 安装包

在目标平台执行，`PACKAGE_VERSION` 为安装包完整版本，`PACKAGE_SIGNING` 为 `unsigned`、`internal` 或 `signed`：

```sh
pnpm --dir apps/product-desktop run test:installed --target mac-arm64 --installer /absolute/path/to/installer.dmg
```

- Windows 使用 `win-x64` 和 EXE。省略 `--installer` 时使用本次打包产物。
- 测试把应用装到私有目录，结束后卸载，不影响员工数据。
- 覆盖包内模块、导航、对话、设备上报、反馈和重启恢复，总期限 18 分钟。
- Windows 上不要同时进行同一产品的其他安装操作。
- 失败时查看上传的截图和 JSON 报告。报告缺失、场景跳过或清理失败都会阻止发布。

<a id="native-update"></a>
## 版本更新

`internal` 包的安装验收会制作 A、B 两个递增版本，用官方更新器完成一次真实升级：

1. 安装 A，下载 B。
2. 取消重启，确认 A 可继续使用。
3. 确认重启并安装 B。
4. 检查版本、会话和草稿保留，旧进程已退出。

结果写入 `.artifacts/native-macos-update-*.json` 或 `.artifacts/native-windows-update-*.json`。`signed` 包需要在两台签名机上分别完成同样的升级。

## 需人工确认

自动化测试不覆盖真实钉钉登录与权限撤销、跨员工隔离、模型效果，以及首次安装的系统安全提示。
