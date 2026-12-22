---
kind: package-reference
description: "企业登录、公司内容、连接器和资料库的协议与服务端访问。"
---

# 企业协议

## Summary

本包定义企业接口，校验请求和回执。员工凭据只由桌面主进程持有。

## Table of Contents

- [登录](#登录)
- [请求与错误](#请求与错误)
- [资料库](#资料库)
- [连接器](#连接器)
- [公司内容](#公司内容)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 登录

| 凭据 | 有效期 |
| --- | --- |
| 访问令牌 | 30 分钟，自动续期 |
| 登录凭据 | 30 天，使用时延长 |

- 网络故障或访问令牌过期时保留登录；登录凭据被撤销、到期或员工停用时需重新登录。
- 主动退出会撤销本设备的全部令牌，撤销失败时保留登录并允许重试。
- 切换员工后，旧请求的结果会被丢弃。
- 续期后不会自动重发写请求。

## 请求与错误

- 只接受 `protocol` 白名单中的方法，员工身份取自主进程会话。
- 公司模型地址必须是 HTTP(S)，不接受用户名、密码、查询参数或片段。
- 错误使用 `HarnessError`，包含错误码、是否可重试和相关资源。

## 资料库

`library.*` 管理资料库、文件夹和文件，方法和数据见[架构](../../../apps/product-desktop/docs/architecture.md#接口)。文件分块读取，校验大小、偏移和结束标记；取消、超限或写入失败时释放传输。

## 连接器

`connectors.list / authorize / revoke` 查看可用连接器并管理本人授权。返回给页面的数据不含服务地址；需要本地命令或额外密钥的连接器显示为不可用。

## 公司内容

- `content.submissions.inspect / submit` 校验并提交单个专家或专家团。
- `content-paths` 拒绝 Windows 非法文件名、重复条目，以及大小写或 Unicode 等价的名称。
- `content-files` 限制读取大小，并检查文件在读取期间是否变化。
- 修改名称、分类或头像会产生新的修订，需要重新提交审核。

## Model Experience

### Product 企业协议

#### What the model sees

本包不组装模型输入；`MCP` 工具结果和资料附件由官方会话记录。

#### Token effect

不增加模型 Token。

#### KV Cache effect

不影响模型缓存。

## Known Limitations and Deferred Work

- 所有操作都需要企业服务在线，并由服务端实时授权。

### Dev Note

单独构建本包使用 `pnpm run build:product`。
