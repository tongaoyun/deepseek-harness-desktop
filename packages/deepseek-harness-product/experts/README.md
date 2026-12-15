---
kind: package-reference
description: "企业桌面专家、专家团与原生委派的集成。"
---

# 专家套件

<a id="summary"></a>
## 概述

员工在“扩展能力 → 专家套件”使用专家和专家团。“市场”展示公司审核内容，“我的”用于创建、导入、编辑和提交个人内容。[包格式与发布流程](../../../apps/product-desktop/docs/company-content.md)

<a id="table-of-contents"></a>
## 目录

客户端 `client/index.ts` 负责装配。`input-sources.ts` 注册原生输入来源，`expert-mentions.ts` 管理引用，`expert-order.ts` 管理排序，`expert-picker.ts` 和 `expert-settings.ts` 分别承载选择器与设置页，`expert-mutations.ts` 统一写入错误处理。Host 的 `expert-catalog.ts` 负责目录与名称解析，`summon-specs.ts` 校验召唤参数。

- [内容与存储](#内容与存储)
- [API 与界面](#api-与界面)
- [执行](#执行)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 内容与存储

专家库使用员工专属包存储，按 SHA-256 定位个人专家版本。读取、执行和导出都会校验包内路径与文件内容。DSH Settings 保存版本引用、展示信息和启用状态。版本冲突时保留草稿。AgentSpec 清单和说明文件限用 UTF-8，每份上限为 128 KiB，`SOUL.md` 必须包含正文。

团队保存每位成员的专家标识、版本和 SHA-256。个人团队可选择独立专家，公司团队引用已发布的公司专家。专家团从目录快照读取，执行时检查启用状态和固定版本；缺少固定版本或摘要不匹配时停止执行。公司内容在会话中固定版本，子会话继承父会话的绑定。

## API 与界面

单独 `@` 引用仅允许已启用、无名称冲突且非团队专属的专家。候选、词典、选择和发送均按当前目录校验；团队专属成员仍可通过所属专家团使用。

普通专家菜单只返回引用，由 DPH 输入触发器关闭菜单并按触发区间和草稿修订号执行插入。专家团需要确认替换或追加示例时，由插件协调一次原生编辑。

`@` 搜索词为空时刷新目录；输入搜索词后优先在当前快照中筛选。没有快照时先加载目录，发送前仍向服务端重新校验引用。

发送专家团引用前检查成员的固定版本、启用状态和名称冲突。个人团不能使用团队专属成员；公司团可使用其专属成员。执行时服务端再次校验。

专家和专家团的选择只对准备选择时的连接和输入框有效。连接重置或插件卸载后，旧选择失效，取消的预加载不再提示失败。

管理页和聊天选择器使用完整的原生 Remote，按插件实例共享专家和专家团目录。DSH `TextSearchIndex` 支持按中英文名称、简介和分类检索。英文简介缺失时显示中文。聊天选择浮层使用原生 `MenuSurface`，团队编辑与选人使用 DSH 弹窗，卡片和成员列表使用 TanStack Virtual 并保留焦点。

复制市场专家时，Host 按专家标识读取完整包。编辑器保留清单、说明和附件，保存后创建个人专家。编辑器也支持 AgentSpec 目录或 ZIP 导入和完整 ZIP 导出。

选择专家或团队会将引用写入当前聊天草稿。替换团队或向已有正文追加示例前需确认。每次确认后重新核对草稿版本，版本变化时停止后续确认和写入。引用和示例由原生编辑器一次提交。[界面交互规范](../../extensions/ui-deepseek-harness-product/DESIGN.md)

## 执行

`list_experts` 返回目录摘要。`summon_expert` 从当前会话的 Agent Preset 派生专家配置并委派给原生 Subagent。专家团通过原生 Agent Team 或子代理协作，主会话汇总结论。工具权限、写入审批和会话记录由 DSH 管理。公司目录 I/O 错误和专家缺失通过 `HarnessError` 报告，保留错误码、本地化文案和原因。

每个插件实例独立管理派发状态。同一会话一次只创建一个专家团，派发成功、失败或取消后均释放该限制。

<a id="model-experience"></a>
## 模型体验

### 专家委派

#### 模型看到的内容

子代理接收任务、`SOUL.md`、可选的 `AGENTS.md` 和固定版本的资源目录。

#### Token 影响

目录摘要、委派任务、专家说明和按需读取的附件内容进入上下文。

#### KV Cache 影响

上下文组装和缓存由 DSH 管理。

## 已知限制与延期工作
<a id="known-limitations-and-deferred-work"></a>

- 专家内容由宿主控制执行权限。

<a id="dev-note"></a>
### 开发备注

在仓库根目录执行 `pnpm --filter @deepseek-harness/product-experts run build` 构建模块，执行 `pnpm exec vitest run packages/deepseek-harness-product/experts` 运行测试。Node.js 与 pnpm 版本由根目录配置统一管理，测试夹具位于 `tests/`。

构建使用官方 `decoratorPlugin()` 转换装饰器，并通过 Typert 编译器校验专家 Remote 元数据。

原生配置 Schema 校验可选的 `maxDepth`，取值为正安全整数；省略时沿用子代理提供方默认值。

专家模块随桌面分发。[许可证](LICENSE) · [分发声明](NOTICE)
