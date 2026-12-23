# 企业桌面架构

企业能力通过官方扩展点接入，固定的官方版本见 [UPSTREAM_TAG](../../../UPSTREAM_TAG)。

## 与官方的分工

| 能力 | 官方提供 | 企业部分负责 |
| --- | --- | --- |
| 专家 | 子代理、系统提示词、设置、工具权限 | 专家内容、目录和版本 |
| 专家团 | Agent Team、消息和任务板 | 团队定义、成员版本和分工 |
| 资料库 | 附件、预览、Office 转换、会话记录 | 权限、目录、上传、归档、搜索和正文读取 |
| 公司连接器 | MCP 管理器、工具加载、审批界面 | 公司目录、员工身份和工具读写声明 |
| 桌面 | 窗口、Host、更新器、插件加载 | 钉钉登录、凭据、公司模型和设备上报 |

## 模块

| 模块 | 职责 |
| --- | --- |
| [product](../../../packages/deepseek-harness-product/product/README.md) | 协议、数据校验和服务端访问 |
| [desktop](../../../packages/deepseek-harness-product/desktop/README.md) | 主进程：登录、凭据、本地文件、Host 启动准备 |
| [runtime](../../../packages/deepseek-harness-product/runtime/README.md) | Host：资料文件、公司连接器、内容版本绑定、公司模型 |
| [experts](../../../packages/deepseek-harness-product/experts/README.md) | 专家和专家团 |
| [ui](../../../packages/extensions/ui-deepseek-harness-product/README.md) | 登录、资料库、连接器和反馈界面 |

## 启动与安全

1. 官方桌面启动前调用产品桌面包的 `start`。
2. 完成钉钉登录，读取企业配置并准备公司模型。
3. 启动 Host，由官方 bundle 机制加载企业插件。

- 员工令牌和企业配置中的机密只留在主进程，页面和 Host 均不接收。
- 页面通过 `window.deepseekHarnessProduct` 调用主进程；主进程校验方法白名单、窗口、来源和主 frame。
- Host 通过带单次凭据的本机套接字访问企业服务。
- 取消操作从页面传到远端请求；退出时等待进行中的操作和清理完成。
- 错误保留错误码、相关资源和是否可重试，诊断不含凭据。

## 资料库

### 权限

| 角色 | 权限 |
| --- | --- |
| 所有者 | 管理成员、资料库和文件，可转移所有权 |
| 可编辑 | 管理文件和文件夹 |
| 仅查看 | 浏览、下载和引用文件 |

- 个人资料库仅本人可访问。共享空间默认仅所有者可见，可授权给员工、部门或全公司。
- 多项授权取最高权限，文件夹继承资料库权限。
- 服务端按 unionId 或 userid 匹配在职员工，每次访问实时校验。组织目录快照有效 26 小时，过期或组织服务故障时拒绝访问。

### 存储

MinIO 保存文件，PostgreSQL 保存资料库、目录、版本、权限和访问记录。引用文件时，主进程校验权限、摘要、大小和版本后交给官方附件流程。对话产物仅在员工选择“保存到资料库”后归档。

### 接口

数据定义见 [`library.ts`](../../../packages/deepseek-harness-product/product/src/library.ts)，请求和回执校验见 [`library-bridge.ts`](../../../packages/deepseek-harness-product/product/src/library-bridge.ts)。

| 方法 | 操作 |
| --- | --- |
| `library.list / get / create / update / delete` | 管理资料库 |
| `library.personal.ensure` | 准备个人资料库 |
| `library.members.* / memberOptions.* / owner.transfer` | 管理成员和所有权 |
| `library.entries.* / folders.create` | 管理文件和文件夹，记录访问 |
| `library.trash.*` | 查看回收站、恢复和彻底删除 |
| `runtime.library.search / text` | 供模型搜索和分段读取正文，页面不可调用 |
| `library.files.*` | 跨库查询、选择、上传、预览和下载 |

- 创建使用幂等键；修改和删除携带期望版本，更新成功后版本加一。
- 页码从 1 开始，每页默认 20 项，最多 100 项。
- 回执校验失败时拒绝整份结果，不显示为空目录。

## 上游升级

官方文件的改动登记在[补丁清单](../../../scripts/upstream-patches/manifest.json)，桌面只在 `apps/desktop/src/main.ts` 调用一次扩展入口，连接器标签只增加一个供其他插件加入连接器的插槽。

1. 修改 `UPSTREAM_TAG` 和 `UPSTREAM_COMMIT`。
2. 运行 `pnpm run sync:upstream`，获取并校验官方标签，再推送到本项目的 `origin`。
3. 新建升级分支，合并官方版本并解决冲突。
4. 运行 `pnpm run verify:upstream`，离线检查版本、补丁和依赖方向。
5. 完成[验收](acceptance.md)。
