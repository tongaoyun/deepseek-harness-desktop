# 产品桌面构建

企业桌面通过官方 Electron 管线启动和打包。产品使用与架构见[项目总览](docs/README.md)；本页是开发和交付入口。

## 内网 Mac 版本维护

发布前从干净的提交构建，记录完整提交号和 DMG 的 SHA-256，以摘要前八位区分同版本构建。创建发布时将标签指向构建提交，用 `git ls-remote origin refs/tags/<标签>` 核对远端提交号。下载附件并核对完整摘要后再开放下载。历史内测包 `fa75c595` 使用源码标签 `source-mac-0.3.0-rc.2-fa75c595`，原分发标签仅保留下载地址。

客户端启动时获取员工密钥，直连 Sub2API。紧急撤权先在 Sub2API 停用对应密钥，再移除 DPH 员工绑定，确认旧客户端的新请求被拒绝，重启后显示未开通。轮换时为同一员工绑定新密钥，重启客户端并核对新密钥用量。仅记录员工编号、密钥标识、操作时间及验证结果，禁止记录密钥原文。

<a id="local-development"></a>
## 本地开发

开发入口加载已构建的产品扩展。完成仓库构建和原生运行时准备后，在仓库根目录执行 `pnpm run start:product-desktop` 打开当前产品装配；`pnpm run dev:product-desktop` 会先构建再启动。钉钉登录和企业目录使用这些入口，官方 `dev:desktop` 和 `start:desktop` 不选择产品扩展。

完整重建前退出开发桌面，构建完成后重新启动；原生客户端的启动模块不支持热替换。

开发状态位于 `apps/desktop/.desktop-build/product-development/`。用 `DSH_PRODUCT_HOME` 指定 Harness 目录，`DSH_PRODUCT_USER_DATA` 指定 Electron 用户数据目录。开发服务地址可通过 `DEEPSEEK_HARNESS_SERVER_URL` 覆盖，安装版读取打包配置。

Host 沿用官方 CLI 包作为安装清单入口，插件管理页据此发现随附的实验插件。自定义插件市场在“插件 → 实验性插件 → 更多”中启用；市场源由用户配置，产品不预置市场源。

## 构建与发布

Gitea 负责开发评审和 CI；手动工作流“同步桌面构建到 GitHub”同步精确源码提交，由原生 runner 构建 Windows x64 和 macOS ARM64。校验及安装验收通过后，安装包同步到公开 GitHub 下载仓库和内网 Gitea Release。

| 模式 | 用途 | 软件内更新 |
| --- | --- | --- |
| `unsigned` | 未签名开发预发布 | 无更新源，手动安装 |
| `internal` | Mac 固定自签、Windows 未签名的免费内部分发 | 下载后确认重启安装；首次安装仍有系统安全提示 |
| `signed` | 正式可信签名及 Mac 公证 | 下载后确认重启安装；需要签名资质与原生签名机 |

构建和发布共用安装包校验规则。Windows 需要 EXE，macOS 需要 DMG，支持自动更新的 macOS 版本还需要 ZIP。发布时按构建提交和 CI 版本核对清单，再校验文件大小和 SHA-256。构建参数、缓存和发布恢复见[交付说明](docs/delivery.md)。

## 发布公司专家与专家团

员工在桌面对话中创建个人内容，通过“提交发布”交由控制中心审核；管理员也可直接导入资源并发布。格式、审核与同步见[公司内容](docs/company-content.md)；公司正文保存在私有内容目录和服务端，不提交到公开桌面仓库。

<a id="native-updates"></a>
## 软件版本更新

更新的是产品软件，沿用官方更新器。`internal` 与 `signed` 使用独立更新源，不混用签名身份；开发预发布不覆盖更新源。固定自签不能代替 Apple 公证，也不消除首次安装限制。

配置见[更新与签名模式](docs/delivery.md#update-modes)，证书办理和保管见[签名与更新接入](docs/signing.md)。每个平台都需通过真实 A→B 安装升级验收，不能只凭构建成功宣称更新可用。

<a id="local-checks"></a>
## 本地检查

产品和专家模块使用根 Vitest 配置。按改动执行模块回归、Loader/profile 集成测试或安装后验收。[验收说明](docs/acceptance.md) · [仓库测试](../../docs/testing.zh.md)
