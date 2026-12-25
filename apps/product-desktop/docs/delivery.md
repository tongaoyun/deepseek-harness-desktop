# 构建与发布

命令均在仓库根目录执行。Gitea 负责开发和 CI，GitHub 原生 runner 构建 Windows x64 和 macOS ARM64 安装包。

## 本地打包

```sh
pnpm --dir apps/product-desktop run package mac-arm64 --unsigned
```

命令沿用官方打包流程，并加入企业模块和配置。根目录的 `package:desktop:*` 打包官方桌面。

## 正式流程

1. 代码合入 `main`，等待 CI 通过。
2. 在 Gitea 手动运行“桌面打包并发布”。
3. GitHub 同时执行整体检查和两个平台的打包、安装验收。
4. 内网 runner 校验产物，自动发布到 Gitea Release。`internal` 和 `signed` 另发公开下载仓库，供应用内更新。

| 输入 | 用途 |
| --- | --- |
| `source_sha` | 要构建的提交，默认 `main` |
| `signing` | `unsigned`、`internal` 或 `signed` |
| `github_run_id` | 恢复发布时填写已成功的 GitHub 构建编号 |

两个平台的源码、版本、大小和 SHA-256 全部一致才会发布。已有版本不会被覆盖。

<a id="update-modes"></a>
## 更新模式

| 模式 | 安装包 | 更新方式 |
| --- | --- | --- |
| `unsigned`（默认） | 未签名，只发布到公司 Gitea | 手动安装 |
| `internal` | Mac 固定自签，Windows 未签名 | 应用内下载，确认后重启安装 |
| `signed` | 可信签名，Mac 经过公证 | 应用内下载，确认后重启安装 |

更新的是公司自己的安装包，由官方更新器完成下载、校验和安装，不访问官方更新服务。`internal` 与 `signed` 使用不同的下载仓库，不能互相更新；从 `unsigned` 切换需要手动安装一次。

`internal` 的更新清单来自 GitHub 公开下载仓库，安装包来自公司 Gitea，因此更新时需要能访问公司 Gitea。

## 仓库配置

| 位置 | 名称 | 用途 |
| --- | --- | --- |
| Gitea 变量 | `DESKTOP_GITHUB_REPOSITORY` | GitHub 源码仓库 |
| Gitea、GitHub 变量 | `DESKTOP_GITHUB_DOWNLOAD_REPOSITORY` | 公开下载仓库 |
| Gitea、GitHub 变量 | `DESKTOP_INTERNAL_DOWNLOAD_REPOSITORY` | 内部版下载仓库，须与上一项不同 |
| Gitea、GitHub 变量 | `DESKTOP_INTERNAL_MAC_CERTIFICATE_SHA256` | 自签证书指纹 |
| Gitea Secret | `DESKTOP_GITHUB_TOKEN` | 同步源码、写入下载仓库 |
| Gitea Secret | `DESKTOP_GITHUB_PROXY_URL` | 访问 GitHub 的代理 |
| Gitea Secret | `RELEASE_USERNAME`、`RELEASE_CREDENTIAL` | 发布到 Gitea |
| GitHub Secret | `DESKTOP_DOWNLOADS_TOKEN` | 上传下载仓库草稿，`unsigned` 不需要 |
| GitHub Secret | `DESKTOP_INTERNAL_MAC_CERTIFICATE`、`DESKTOP_INTERNAL_MAC_PASSWORD` | 自签证书 |

下载仓库至少要有一条提交，否则无法发布 Release。首次创建 GitHub 源码仓库（默认私有）：

```sh
gh auth login --hostname github.com --git-protocol https --scopes workflow
node apps/product-desktop/scripts/sync-github.mjs --repository OWNER/deepseek-harness-desktop --create
```

已有仓库省略 `--create`。同步只推送 `main` 和固定的官方标签，遇到分叉直接失败，不强推。

<a id="signed"></a>
### 正式签名更新

`signed` 另需两个 JSON 变量，均以 `win-x64` 和 `mac-arm64` 为键：

| 变量 | 值 |
| --- | --- |
| `DESKTOP_SIGNING_RUNNERS` | runner 标签数组，包含 `self-hosted`、系统、架构和专用标签 |
| `DESKTOP_SIGNING_CONFIG_DIRS` | 仓库外的绝对配置目录 |

每台签名机的 `presets/production.env` 包含：

```dotenv
DSH_DESKTOP_APP_ID=com.instudio.deepseek-harness.desktop
DSH_DESKTOP_AUTO_UPDATE_ENV=production
DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN=https://policy.invalid
```

最后一项是官方打包要求的占位值，企业版不启用强制升级。签名凭据放在官方约定的 `secrets/windows-signing.env` 和 `secrets/macos-signing.env`。证书准备见[签名](signing.md)。

## 故障恢复

| 情况 | 处理 |
| --- | --- |
| 单个平台或草稿上传失败 | 在 GitHub 选择 **Re-run failed jobs** |
| GitHub 已成功，内网发布失败 | 重新运行 Gitea 工作流，填写原 `github_run_id`、`source_sha` 和 `signing` |
| 产物已过期 | 启动新构建，生成新版本 |
| 同步后 GitHub Actions 处于关闭状态 | 按错误信息处理后重新运行同步 |
| 权限、校验或内容冲突 | 查明原因后再运行，不要删除或替换已发布文件 |

临时网络错误会自动重试，写操作结果不明时先读回确认，不会重复提交。

## 保留规则

- Actions 安装包保留 1 天，日志、截图和验收报告保留 14 天。
- 开发预发布和更新渠道各保留最近两个版本。
- “桌面 Release 回收”每天 09:00（北京时间）执行。手动运行默认只预览，开启 `apply` 才删除。

## Mac 内网手动包

供 Apple 芯片 Mac 内测使用。应用检查到新构建号后打开发布页，由员工手动下载安装。

1. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs bump` 递增构建号，测试通过后提交。
2. 执行上方的本地打包命令。
3. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs`，校验镜像并生成安装说明和摘要。
4. 用输出的 `internal-mac-<构建号>` 作为标签指向构建提交，上传 DMG 和两个文本文件。
5. 下载附件核对 SHA-256，再更新 Nacos 的 `deepseek-harness.desktop.mac-arm64-build`。

## 员工密钥

- **紧急停用**：先在 Sub2API 停用密钥，再移除员工绑定。确认旧客户端的请求被拒绝，重启后显示未开通。
- **轮换**：为同一员工绑定新密钥，重启客户端并核对新密钥有用量。

只记录员工编号、密钥标识、时间和结果，不记录密钥原文。
