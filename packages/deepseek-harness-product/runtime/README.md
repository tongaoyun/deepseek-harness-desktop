---
kind: package-bundle
description: "在 Host 中接入资料文件、公司连接器、公司内容版本和公司模型。"
---

# 企业运行时

## Summary

本包在 Host 中处理资料文件，接入公司连接器，固定会话使用的公司内容版本，并配置公司模型。

## Table of Contents

- [资料文件](#资料文件)
- [公司连接器](#公司连接器)
- [公司模型](#公司模型)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 资料文件

- 从资料库选择的文件进入官方附件流程，由官方负责上传、重试、会话记录和工具审批。
- 对话产物可保存到资料库。Host 按会话事件找到文件，核对路径、版本和大小后交给主进程上传。
- Office 预览的临时文件清理失败时提示重启桌面。
- `search_library` 和 `read_library_file` 供模型搜索和阅读员工有权访问的资料，权限由服务端逐次核对，只读。

## 公司连接器

服务端目录中可用的连接器注册到官方 MCP 管理器，工具按需加载，经主进程代理以当前员工身份调用。

- 目录未声明的工具拒绝执行；声明为写入的工具每次先请员工确认。
- 目录检查失败时保留已注册的连接器，下次检查成功后更新。
- 检查间隔和单次调用期限由 `connectors.refreshIntervalMs`（默认 5 分钟）和 `connectors.toolCallTimeoutMs`（默认 2 分钟）设置。

## 公司模型

模型由服务端下发，密钥通过官方凭据服务读取。`deepseek-` 开头的模型使用官方 DeepSeek 适配器，其他模型使用 `llm-pi-ai/provider`。

用户当前选择的模型有效时保持不变；无效或首次启动没有可用模型时，使用服务端返回的第一个公司模型。

## Model Experience

### Product 企业运行时

#### What the model sees

公司专家内容按会话固定版本，子会话沿用父会话的版本。技能由官方 `SkillProvider` 加载。有可用的公司连接器时，系统提示词列出其名称和用途；资料库提供搜索和阅读两个工具。

#### Token effect

工具定义、工具结果和用户选择的文件占用上下文。

#### KV Cache effect

由官方请求组装管理。

## Known Limitations and Deferred Work

- 同步公司内容需要员工已登录，并能访问组织服务。

### Dev Note

卸载插件时等待进行中的操作结束；取消单个读取不影响共享同一操作的其他读取。
