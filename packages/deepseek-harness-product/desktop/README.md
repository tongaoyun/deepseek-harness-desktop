---
kind: package-reference
description: "认证产品桌面用户，管理凭据、原生操作与产品资源。"
---

# 产品桌面

<a id="summary"></a>
## 概述

进入企业工作区前通过钉钉登录。短期访问令牌和 30 天长期登录凭据由 Electron 主进程使用操作系统加密存储，按服务地址隔离。主进程按登录状态变更顺序保存或清除凭据，保存使用 DSH 原子写入。重启后静默恢复登录，临时断网保留凭据。可信桌面扩展管理产品请求与资源。

<a id="table-of-contents"></a>
## 目录

- [组合与启动](#assembly)
- [身份与模型](#identity)
- [资料库文件](#library-files)
- [公司内容](#company-content)
- [设备与反馈](#device-and-feedback)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="assembly"></a>
## 组合与启动

`createExtension` 向官方壳提供启动准备、产品分发、事件和关闭钩子。产品组合负责 `desktop-extension.json`、`assembly.json`、品牌资源与产品配置。官方 profile 默认不加载产品扩展。参见[产品子系统](../../../docs/subsystems/deepseek-harness-product.md)。

扩展启动时校验 `product.json` 的服务地址，通过 Schema 读取文件限制、设备上报和公司目录刷新间隔，拒绝未知配置项。开发环境可覆盖服务地址，打包应用使用资源内的配置。

DSH Loader 从专家包的 `desktop.patch.yml` 加载专家和普通子代理工具。新会话默认开启 Agent Team，用户可通过原生会话开关调整。

产品首次准备桌面 profile 时启用原生语音输入；macOS 同时启用 Computer Use，并将未另行选择模式的新会话默认设为 PTC。语音识别模型通过原生插件详情的“下载并准备”安装；Computer Use 的屏幕录制、辅助功能和应用授权沿用原生权限流程。Windows 不启用 macOS Computer Use。

AI 浏览器操作使用原生 Playwright MCP，以有窗口的独立 Chromium 浏览器运行，每个会话独立保存本次运行状态；首次使用缺少浏览器时，通过原生 `browser_install` 工具安装。初始化按原生 bundle、profile 和 home 层叠配置检测已有浏览器提供方，保留默认模式、浏览器参数与禁用设置。三个能力的选择和浏览器配置保存到原生 profile，后续可在原生插件管理中关闭或调整，重启与升级不重新覆盖用户选择。已有会话保留模式；使用 Computer Use 时选择 PTC。

同一扩展的并发 Host 准备请求共享一个操作；关闭会取消并等待准备、认证、目录同步与桥接的实际结束。重复关闭共享同一个清理结果，避免退出期间重复销毁资源或让迟到的启动结果继续写入配置。

企业登录、工作区配置和推理 overlay 准备完成前不启动 Host。启动授权和工作区内重新登录共用整窗登录布局；工作区内使用原生 Modal 保留会话节点、草稿和返回焦点，不导航或重载工作区。桌面壳将认证后环境和有序 overlay 交给原生 profile 启动器，加载产品运行时与内建专家；员工令牌留在主进程。通用扩展传输与页面重载规则见 [Desktop](../../../apps/desktop/README.md#low-level-development-overrides)。

通过 `pnpm --dir apps/product-desktop run package <target>` 打包产品，未签名制品添加 `--unsigned`。该入口将本包的 `assembly.json` 交给官方桌面构建流程。根目录的 `package:desktop:*` 命令打包官方桌面。

桌面构建将 `electron` 保留为外部依赖，由正在运行的 Electron 进程提供主进程 API。


<a id="identity"></a>
## 身份与模型

产品使用钉钉身份。个人 API Key 和自配模型沿用 DSH 凭据服务。

员工切换时，主进程取消旧身份的产品请求，释放文件句柄和待上传选择，并关闭该员工的公司目录同步。

同一员工重新登录后，公司专家与专家团在下次读取或执行时恢复；换成其他员工须重启桌面端。公司内容恢复共享一次初始化，等待旧同步清理完成，取消单个读取不影响其他读取；初始化失败可重试，已有任务仍使用固定版本。关闭同时等待这些身份清理完成。登录信息的凭据文件写入或删除失败仍等待清理，通过主进程日志报告；本地登录信息可能过时，需修复存储后重新登录。

并发登录调用共享一次授权尝试，浏览器授权期限为 5 分钟，调用方传输期限晚于授权期限。取消一个调用方只结束其等待；最后一个调用方取消时结束授权。关闭会取消并等待全部授权尝试，旧响应不能替换当前员工会话。

启动时钉钉登录或工作区配置请求遇到网络中断、超时、服务端暂时不可用时，显示中文重试或退出对话框。用户确认后重新认证并读取配置；成功前不启动 Host、不写入推理配置。登录超时允许重新授权，认证失效返回正常登录流程。网络失败保留本机数据及未被服务端撤销的登录记录；不使用旧推理配置或默认模型继续启动。格式错误仍作为启动错误报告。

主进程从 Electron 提供 `runtime.environment.desktopVersion`，Renderer 无法覆盖。Host 与 HTTP 请求将调用方取消与扩展生命周期信号组合。关闭时停止后台刷新，取消待处理操作并等待完成。单项清理失败仍按顺序释放其余资源、等待在途请求与授权结束，最后汇总报告错误。不含凭据的产品诊断保留错误码、资源 ID、可重试性和依赖结果。

企业启动先通过钉钉认证，再按服务端 Bootstrap 的精确模型 ID 追加公司模型。产品 profile 关闭原生账号设置与账号模型路由；原生欢迎页通过公司凭据元数据直接进入工作区，账号底层服务保留作桌面壳启动依赖。模型适配器、默认选择和凭据隔离见[产品运行时的公司模型](../runtime/README.md#公司模型)。已有 Session 的模型通过官方选择器管理。

<a id="library-files"></a>
## 资料库文件

资料库文件在服务端筛选、排序和分页。主进程核对员工权限、SHA-256 和文件大小，通过分块传输提供原件。预览使用 Harness 的 `document.preview`，Word 和 PowerPoint 使用原生 Office 转换。预览和引用在读取完成后记录访问，下载在用户选定保存位置后记录访问。

上传支持本地文件、文件夹和会话中已展示的产物。文件夹保留根目录、子目录和空目录。每次最多选择 16 层、100 个目录、1,000 个文件。重叠路径只登记一次，包含符号链接、空文件或超限文件时拒绝整次选择。待上传文件总量上限为 `uploadMaxBytes` 的两倍，最高 100 MiB。

页面仅获得选择句柄和相对目录。主进程上传前重新获取服务端限额，核对本地文件身份、大小、修改时间和状态变更时间。文件变化后须重新选择。重试沿用原目标、摘要和幂等键。退出、切换员工或超过 `transferLifetimeMs` 会释放闲置选择。会话产物的来源由 Host 核实，来源会话标识仅向文件创建者返回。

`product.json` 的 `libraryFiles` 配置文件限制：预览 32 MiB、表格 16 MiB、Office 输入 50 MiB、转换输出 100 MiB、下载 250 MiB、上传 50 MiB，临时传输有效 15 分钟，请求期限 5 分钟，最多 8 个并行传输。省略项使用默认值，未知项或越界值会阻止启动。上传还受服务端实时限制。

<a id="company-content"></a>
## 公司内容

个人专家配置使用 DSH Settings。本机技能由 DSH 文件系统提供方加载。公司内容的同步与发布见[公司内容说明](../../../apps/product-desktop/docs/company-content.md)。

启动和打开市场时先展示该员工的本地目录，再在后台刷新。个人专家团按标识和摘要读取成员，缓存缺失时下载指定版本。关闭桌面会取消并等待同步、读取和绑定操作完成。

每个会话独立保存版本绑定。同一会话的绑定写入按顺序执行。绑定、恢复和执行前都会校验磁盘文件。校验失败返回 `COMPANY_CONTENT_CACHE_INVALID`，保留原文件与绑定记录。

<a id="device-and-feedback"></a>
## 设备与反馈

`DesktopSupport` 在员工认证后上报主进程采集的 Electron 应用版本、平台、架构、显示缩放及操作系统凭据加密状态。设备标识复用 Harness 原生 `getOrCreateAnonymousUserId`，将当前 `$DSH_HOME`（默认 `~/.dsh`）的匿名 UUID 哈希为公司上报用 UUIDv8；原始匿名 ID 不发送到服务端或页面。同一 home 跨重启共用设备，切换或重置 home 创建新设备。匿名 ID 持久化沿用原生尽力写入语义；home 不可写时仅保证本次进程稳定。打包的 `product.json` 必须提供 `support.heartbeatIntervalMs`（60,000–3,600,000）及 `support.reportIntervalMs`（不小于心跳间隔，不超过 86,400,000）。完整能力上报之间发送在线心跳，元信息变更触发完整上报。失败保留可见的异常状态，在窗口聚焦或下一周期重试，不阻塞对话；恢复成功清除失败码，保留最近完整上报时间。账号切换取消请求并重置员工状态；关闭时取消并等待在途操作。

产品设置入口提供员工主动反馈，包含正文、分类及最多四张主动选择的 PNG/JPEG/WebP 截图，每张不超过 5 MiB。主进程校验内容、补充真实版本和设备 ID，并使用员工范围内的 UUID 幂等键提交；渲染进程仅收到非空回执 ID。失败、取消或回执无效时保留草稿及重试键，修改内容生成新键。设备上报和反馈不收集对话历史、本地路径、员工令牌或运行 Bootstrap 密钥。

<a id="model-experience"></a>
## 模型体验

### 产品桌面

#### 模型看到的内容

主进程通过 `prepareHost` 向 Host 提供推理配置。员工令牌留在主进程，Renderer 不接收员工令牌或运行时 Bootstrap 机密。

#### Token 影响

认证和原生操作不增加模型 Token。

#### KV Cache 影响

此包不组装模型请求或缓存条目。

## 已知限制与延期工作
<a id="known-limitations-and-deferred-work"></a>

- 登录需要可访问的产品服务，打包需要目标平台工具链。

<a id="dev-note"></a>
### 开发备注

打包使用官方 [Host smoke](../../../apps/desktop/scripts/smoke-runtime.ts) 和[产物 smoke](../../../apps/desktop/scripts/smoke-prepared-runtime.ts) 验证运行时。签名和安装验证见[交付说明](../../../apps/product-desktop/docs/delivery.md)与[验收说明](../../../apps/product-desktop/docs/acceptance.md)。
