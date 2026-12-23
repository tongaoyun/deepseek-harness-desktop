---
kind: package-reference
description: "企业桌面主进程：登录、凭据、本地文件和 Host 启动准备。"
---

# 桌面主进程

## Summary

官方桌面启动前调用本包的 `start`。本包完成钉钉登录，准备公司模型和企业插件，然后启动 Host。打包和发布见[构建与发布](../../../apps/product-desktop/docs/delivery.md)。

## Table of Contents

- [登录与凭据](#登录与凭据)
- [默认能力](#默认能力)
- [资料库文件](#资料库文件)
- [公司连接器](#公司连接器)
- [公司内容](#公司内容)
- [设备与反馈](#设备与反馈)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 登录与凭据

- 访问令牌和 30 天登录凭据由操作系统加密保存，按服务地址隔离。重启后自动恢复登录。
- 浏览器授权限时 5 分钟。同时发起的登录共用一次授权。
- 断网或服务暂时不可用时提示重试或退出，并保留登录信息；登录成功前不启动 Host。
- 切换员工时取消旧请求、释放文件并停止内容同步。换成其他员工后需要重启桌面，才能使用公司专家。

## 默认能力

首次准备桌面配置时启用以下官方能力，用户之后可在插件管理中调整，升级不会覆盖用户选择。

| 能力 | 平台 |
| --- | --- |
| Agent Team | 全部 |
| 语音输入 | 全部 |
| 连接器标签 | 全部 |
| Playwright 浏览器操作 | 全部 |
| Computer Use，新会话默认 PTC 模式 | macOS |

公司模型由服务端下发，适配方式见[公司模型](../runtime/README.md#公司模型)。

## 资料库文件

主进程校验权限、SHA-256 和大小后传输文件，页面只得到选择句柄，不接触本地路径。

| 限制 | 默认值 |
| --- | --- |
| 上传 / 下载 | 50 MiB / 250 MiB |
| 预览 / 表格 / Office 输入 | 32 / 16 / 50 MiB |
| Office 转换输出 | 100 MiB |
| 单次选择文件夹 | 16 层、100 个目录、1,000 个文件 |
| 单次待上传总量 | 单文件上限的两倍，最高 100 MiB |
| 临时传输有效期 / 请求期限 / 并行数 | 15 分钟 / 5 分钟 / 8 |
| 预览期间复核权限的间隔 | 5 秒，打开和结束时必查 |

大小、期限、间隔和并行数可通过 `product.json` 的 `libraryFiles` 修改。上传还受服务端限额约束。包含符号链接、空文件或超限文件时拒绝整次选择；文件在选择后发生变化时需重新选择。

## 公司连接器

Host 访问本机回环地址上的代理，代理只接受本次启动生成的凭据，再用当前员工会话转发到服务端。页面和 Host 不接触员工令牌与上游地址。员工授权在系统浏览器中完成。

## 公司内容

先显示本地目录，再从服务端刷新。每个会话固定使用的内容版本，执行前重新校验；校验失败返回 `COMPANY_CONTENT_CACHE_INVALID` 并保留原文件。格式和审核见[专家与专家团](../../../apps/product-desktop/docs/company-content.md)。

<a id="device-and-feedback"></a>
## 设备与反馈

- 登录后上报 Electron 版本、平台、架构、显示缩放和凭据加密能力。设备标识由官方匿名 ID 派生，原始 ID 不外传。
- 上报间隔由 `product.json` 的 `support.heartbeatIntervalMs` 和 `support.reportIntervalMs` 设置。失败写入日志并重试，不影响对话。
- 反馈支持文字和最多 4 张 PNG、JPEG 或 WebP 截图，每张不超过 5 MiB。提交失败保留草稿。
- 上报和反馈不收集对话内容、本地路径或凭据。

## Model Experience

### Desktop 桌面主进程

#### What the model sees

主进程通过 `prepareHost` 向 Host 提供推理配置，不提供员工令牌。

#### Token effect

不增加模型 Token。

#### KV Cache effect

不组装模型请求，不影响缓存。

## Known Limitations and Deferred Work

- 登录需要能访问企业服务，打包需要目标平台的工具链。

### Dev Note

`product.json` 是打包后的产品配置，未知项或越界值会阻止启动。
