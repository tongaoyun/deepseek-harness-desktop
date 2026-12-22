---
kind: package-bundle
description: "企业桌面的专家和专家团。"
---

# 专家套件

## Summary

员工在“扩展能力 → 专家套件”使用专家和专家团。“市场”展示公司审核内容，“我的”用于创建、导入、编辑和提交个人内容。包格式和审核流程见[专家与专家团](../../../apps/product-desktop/docs/company-content.md)。

## Table of Contents

- [内容与版本](#内容与版本)
- [使用](#使用)
- [执行](#执行)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 内容与版本

- 专家内容按 SHA-256 保存，读取、执行和导出时校验路径和内容。
- 官方设置保存版本引用、展示信息和启用状态。
- 专家团固定每位成员的版本和摘要；成员缺失或摘要不符时停止执行。个人专家团的成员有新版本时显示提示，编辑并保存后改用当前版本。
- 启用专家团会同时启用成员；停用专家团不停用成员。
- 公司内容按会话固定版本，子会话沿用父会话的版本。
- 复制市场专家会生成个人专家，保留说明和附件。

## 使用

- 输入 `@` 可引用已启用且名称不冲突的专家；团队专属成员只能通过所属专家团使用。
- 卡片或详情中的“使用”会按需启用并把引用写入当前会话草稿；没有会话时新建会话。替换团队或向已有正文追加示例前需确认。
- 输入框的专家选择器列出已启用内容；一个都未启用时列出全部，选中即启用。
- 发送前和执行时都会重新校验引用。
- 英文简介缺失时显示中文。

## 执行

`list_experts` 返回专家目录，`summon_expert` 把任务交给官方子代理。专家团使用官方 Agent Team 或子代理协作，由主会话汇总。工具权限、审批和会话记录由官方管理。

同一会话一次只能创建一个专家团。`maxDepth` 可限制委派深度，省略时使用官方默认值。

## Model Experience

### Expert delegation 专家委派

#### What the model sees

子代理接收任务、`SOUL.md`、可选的 `AGENTS.md` 和固定版本的资源目录。

#### Token effect

专家目录、委派任务、专家说明和按需读取的附件占用上下文。

#### KV Cache effect

由官方请求组装管理。

## Known Limitations and Deferred Work

- 专家内容不能授予工具权限，权限由官方会话设置决定。

### Dev Note

修改 Remote 接口后运行 `pnpm --filter @deepseek-harness/product-experts run build`，重新生成 `src/generated/`。

[许可证](LICENSE) · [分发声明](NOTICE)
